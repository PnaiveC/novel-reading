import {
  extendedWindow,
  grownWindowStart,
  trimmedWindowStart,
  firstVisible,
  windowAround,
  type ChapterWindow,
  type ReadingPosition,
} from '../core/continuous'
import { anchorScrollTop, pageTurnTop } from '../core/scroll'

export type { ChapterWindow, ReadingPosition }

export interface ReadingViewportOptions {
  /** 正文滚动区（`.reader`）。module 自己测量、自己改章节窗口、自己补偿 scrollTop */
  container: HTMLElement
  /** 章节总数。换书 / 切编码都会变，所以用 getter 而不是数字 */
  chapterCount: () => number
  /** 章节窗口变化后等界面渲染完再测量；App 传 Vue 的 nextTick */
  afterRender?: () => Promise<void>
  nextFrame?: (callback: () => void) => number
  cancelFrame?: (handle: number) => void
}

/**
 * N1：阅读视口。读懂「读到哪儿」只需要这一个 interface——
 * 它把滚动坐标算成阅读位置（章节 + 段落锚点），也把阅读位置摆成滚动坐标，
 * 中间那些测量、章节窗口、`restoring` 标记都是它自己的事。
 *
 * 三条 C4 滚动规则（见 docs/adr/0001）住在这里，别拆开：
 * 补 / 裁窗口后按锚点元素量校正 scrollTop、跳章时窗口一次摆到位、overflow-anchor 两边不抢。
 */
export interface ReadingViewport {
  /** 落位：段落锚点 0 连章节标题一起顶到顶部，> 0 就落到那一段 */
  jumpTo(chapterIndex: number, paragraphIndex: number, offset?: number): Promise<void>
  /** 本章开头 / 结尾（Home / End） */
  chapterStart(): void
  chapterEnd(): void
  /** 按时间前进，返回 false 表示已到全书末尾 */
  advance(seconds: number, speed: number): boolean
  /** 翻页：最多一屏，不越过上下边界（PgDn / PgUp） */
  turnPage(direction: 1 | -1): void
  /** 立刻按当前滚动位置同步一次（切后台 / 卸载前 flush） */
  syncPosition(): void
  /** 该渲染哪几章 */
  chapterWindow(): ChapterWindow
  onPosition(listener: (position: ReadingPosition) => void): () => void
  /** 订阅时先回调一次当前窗口，免得调用方自己再读一遍 */
  onWindowChange(listener: (window: ChapterWindow) => void): () => void
  destroy(): void
}

export function createReadingViewport(options: ReadingViewportOptions): ReadingViewport {
  const container = options.container
  const chapterCount = options.chapterCount
  const afterRender = options.afterRender ?? (() => Promise.resolve())
  const nextFrame = options.nextFrame ?? ((callback) => requestAnimationFrame(callback))
  const cancelFrame = options.cancelFrame ?? ((handle) => cancelAnimationFrame(handle))

  const positionListeners = new Set<(position: ReadingPosition) => void>()
  const windowListeners = new Set<(window: ChapterWindow) => void>()

  let window: ChapterWindow = { start: 0, end: 0 }
  let position: ReadingPosition = { chapterIndex: 0, paragraphIndex: 0 }
  /** 程序性滚动 / 补裁补偿期间不要把中间态当成用户位置写进进度 */
  let restoring = false
  /** 滚动同步的节流帧 */
  let syncFrame = 0
  /** 等布局稳定的两帧（记着才能取消，卸载后不留回调） */
  const heldFrames = new Set<number>()
  let destroyed = false

  // 补偿由这边负责，就别让浏览器再补一次（ADR-0001 第 3 条）。
  // App.vue 的 .reader 上也有同一条声明，管 JS 跑起来之前的首屏。
  container.style.setProperty('overflow-anchor', 'none')

  function scheduleFrame(callback: () => void): number {
    let handle = 0
    handle = nextFrame(() => {
      heldFrames.delete(handle)
      callback()
    })
    heldFrames.add(handle)
    return handle
  }

  /** 程序性滚动后按住两帧：等布局稳定，别把中间态当成用户位置 */
  function holdRestore(): void {
    restoring = true
    scheduleFrame(() => {
      scheduleFrame(() => {
        restoring = false
      })
    })
  }

  // 段落只有一个文本节点。二分定位第一行可见文字，换行后仍按同一字符恢复。
  function characterBox(node: HTMLElement, index: number) {
    const text = node.firstChild
    if (!text || text.nodeType !== 3 || !text.textContent) return null
    const range = node.ownerDocument.createRange()
    const start = Math.min(index, text.textContent.length - 1)
    range.setStart(text, start)
    range.setEnd(text, start + 1)
    return range.getBoundingClientRect?.() ?? null
  }

  function visibleOffset(node: HTMLElement) {
    const top = container.getBoundingClientRect().top
    const box = node.getBoundingClientRect()
    if (box.top >= top || box.height < container.clientHeight / 2) return 0
    let lo = 0
    let hi = (node.textContent?.length ?? 1) - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const rect = characterBox(node, mid)
      if (!rect) return 0
      if (rect.bottom <= top) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  function topParagraph(): ReadingPosition | null {
    const nodes = container.querySelectorAll<HTMLElement>('[data-p]')
    const index = firstVisible(nodes.length, i => nodes[i].getBoundingClientRect().bottom,
      container.getBoundingClientRect().top)
    if (index < 0) return null
    const node = nodes[index]
    const section = node.closest<HTMLElement>('[data-chapter]')
    if (!section) return null
    const offset = visibleOffset(node)
    return { chapterIndex: Number(section.dataset.chapter), paragraphIndex: Number(node.dataset.p),
      ...(offset ? { offset } : {}) }
  }

  function sectionOf(chapterIndex: number): HTMLElement | null {
    return container.querySelector<HTMLElement>(`[data-chapter="${chapterIndex}"]`)
  }

  /** 章节顶边在内容坐标里的位置（跳章 / 章首章末落位都用它） */
  function sectionTop(section: HTMLElement): number {
    return (
      section.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
    )
  }

  /** 视口顶部第一个还看得见的元素（章节标题或段落）：拿它当锚点校正滚动 */
  function pickAnchor(): HTMLElement | null {
    const top = container.getBoundingClientRect().top
    for (const node of container.querySelectorAll<HTMLElement>('[data-chapter] > *')) {
      if (node.getBoundingClientRect().bottom > top) return node
    }
    return null
  }

  function anchorOffset(node: HTMLElement): number {
    return node.getBoundingClientRect().top - container.getBoundingClientRect().top
  }

  function reportPosition(next: ReadingPosition): void {
    if (next.chapterIndex === position.chapterIndex && next.paragraphIndex === position.paragraphIndex && next.offset === position.offset) {
      return
    }
    position = next
    for (const listener of positionListeners) listener(next)
  }

  function setWindow(next: ChapterWindow): void {
    if (next.start === window.start && next.end === window.end) return
    window = next
    for (const listener of windowListeners) listener(next)
  }

  /**
   * 在窗口头上补 / 裁章节。按锚点元素把视线钉回原处：
   * 浏览器自己的 scroll anchoring 先动过手时不重复加，没动手时正好补齐（ADR-0001 第 1 条）。
   */
  async function moveWindowStart(nextStart: number): Promise<void> {
    if (nextStart === window.start) return
    const anchor = pickAnchor()
    const offsetBefore = anchor ? anchorOffset(anchor) : 0
    setWindow({ ...window, start: nextStart })
    await afterRender()
    if (anchor?.isConnected) {
      container.scrollTop = anchorScrollTop(container.scrollTop, offsetBefore, anchorOffset(anchor))
    }
    holdRestore()
  }

  /**
   * 按当前章把渲染窗口补到两头——往后长保证滚到章末直接接上下一章，
   * 往前长保证往回滚不会撞到「窗口头」。
   */
  async function ensureWindow(anchor: number): Promise<void> {
    const total = chapterCount()
    if (!total) return
    const extended = extendedWindow(window, anchor, total)
    if (extended.end !== window.end) setWindow({ ...window, end: extended.end })
    const backStart = grownWindowStart(window, anchor, total)
    if (backStart < window.start) await moveWindowStart(backStart)
    const trimStart = trimmedWindowStart(window, anchor, total)
    if (trimStart > window.start) await moveWindowStart(trimStart)
  }

  /** 落位：段落锚点 0 时连章节标题一起顶到顶部，> 0 时把那一段顶到顶部 */
  function placeAt(chapterIndex: number, paragraphIndex: number, offset = 0): void {
    const section = sectionOf(chapterIndex)
    const node =
      paragraphIndex > 0 || offset > 0
        ? section?.querySelectorAll<HTMLElement>('[data-p]')[paragraphIndex]
        : null
    const rect = offset && node ? characterBox(node, offset) : null
    if (rect) {
      container.scrollTop += rect.top - container.getBoundingClientRect().top
      return
    }
    container.scrollTop = node ? sectionTop(node) : section ? sectionTop(section) : 0
  }

  function syncPosition(): void {
    if (restoring || destroyed) return
    if (!container.clientHeight) return
    const next = topParagraph()
    if (!next) return
    reportPosition(next)
    void ensureWindow(next.chapterIndex)
    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 1) {
      void fillBelow(container.scrollTop + Math.max(1, container.clientHeight / 2))
    }
  }

  function onScroll(): void {
    if (restoring || syncFrame) return
    syncFrame = nextFrame(() => {
      syncFrame = 0
      syncPosition()
    })
  }

  // 极短章节可能连三章也铺不满一屏。先补足目标下方的正文，避免滚动条提前到底。
  async function fillBelow(target: number): Promise<void> {
    let required = target + container.clientHeight
    while (!destroyed && container.clientHeight && window.end < chapterCount() - 1) {
      const last = sectionOf(window.end)
      if (!last) break
      const bottom = last.getBoundingClientRect().bottom - container.getBoundingClientRect().top + container.scrollTop
      if (bottom > required) break
      required = target + 2 * container.clientHeight
      setWindow({ ...window, end: Math.min(chapterCount() - 1, window.end + 3) })
      await afterRender()
    }
  }

  async function jumpTo(chapterIndex: number, paragraphIndex: number, offset?: number): Promise<void> {
    restoring = true
    position = { chapterIndex, paragraphIndex, offset: offset || undefined }
    setWindow(windowAround(chapterIndex, chapterCount()))
    await afterRender()
    const section = sectionOf(chapterIndex)
    const target = paragraphIndex > 0 || offset ? section?.querySelectorAll<HTMLElement>('[data-p]')[paragraphIndex] : section
    if (target) await fillBelow(offset ? sectionTop(target) + target.getBoundingClientRect().height : sectionTop(target))
    if (destroyed || position.chapterIndex !== chapterIndex || position.paragraphIndex !== paragraphIndex) return
    placeAt(chapterIndex, paragraphIndex, offset)
    holdRestore()
    await ensureWindow(chapterIndex)
  }

  function chapterStart(): void {
    const section = sectionOf(position.chapterIndex)
    if (!section) return
    container.scrollTop = sectionTop(section)
    reportPosition({ chapterIndex: position.chapterIndex, paragraphIndex: 0 })
    holdRestore()
  }

  function chapterEnd(): void {
    const section = sectionOf(position.chapterIndex)
    if (!section) return
    // 末段留在本屏内，避免把下一章标题当作本章结尾。
    const last = section.querySelector<HTMLElement>('[data-p]:last-child') ?? section
    const bottom = last.getBoundingClientRect().bottom - container.getBoundingClientRect().top + container.scrollTop
    container.scrollTop = Math.max(sectionTop(section), bottom - container.clientHeight + 12)
    const next = topParagraph()
    if (next?.chapterIndex === position.chapterIndex) reportPosition(next)
    holdRestore()
  }

  // 只保留浏览器取整造成的余量，窗口裁剪后的坐标以实际位置为准。
  let remainder = 0
  function advance(seconds: number, speed: number): boolean {
    if (destroyed) return false
    if (restoring || !container.clientHeight) return true
    const before = container.scrollTop
    const distance = remainder + speed * seconds
    if (distance >= 1) {
      container.scrollTop = before + Math.floor(distance)
    }
    remainder = distance - (container.scrollTop - before)
    if (container.scrollTop + container.clientHeight < container.scrollHeight - 1) return true
    remainder = 0
    // 短章可能只滚到了当前窗口底部。同步前记录边界，等新章节渲染后再判定。
    const last = window.end >= chapterCount() - 1
    syncPosition()
    return !last
  }

  function turnPage(direction: 1 | -1): void {
    container.scrollTop = pageTurnTop(
      {
        scrollTop: container.scrollTop,
        clientHeight: container.clientHeight,
        scrollHeight: container.scrollHeight,
      },
      direction,
    )
    syncPosition()
  }

  container.addEventListener('scroll', onScroll, { passive: true })

  return {
    jumpTo,
    chapterStart,
    chapterEnd,
    advance,
    turnPage,
    syncPosition,
    chapterWindow: () => ({ ...window }),
    onPosition(listener) {
      positionListeners.add(listener)
      return () => positionListeners.delete(listener)
    },
    onWindowChange(listener) {
      windowListeners.add(listener)
      listener({ ...window })
      return () => windowListeners.delete(listener)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      container.removeEventListener('scroll', onScroll)
      if (syncFrame) cancelFrame(syncFrame)
      syncFrame = 0
      for (const handle of heldFrames) cancelFrame(handle)
      heldFrames.clear()
      positionListeners.clear()
      windowListeners.clear()
    },
  }
}

import { precedes, type Location } from '../core/search'
import { MAX_SNAPSHOTS, type Snapshot } from '../core/library'
import { computed, ref } from 'vue'
import { bookFromText, computeBookId, loadBookFromBytes, type LoadedBook } from '../core/book'
import { ENCODING_LABELS, looksGarbled, type Encoding } from '../core/encoding'
import {
  createLibrary,
  StorageFullError,
  type Library,
  type ReadingProgress,
  type StoredBook,
} from '../core/library'
import { createNoticeBoard, type NoticeBoard } from '../core/notice'
import { inheritSerial, type UpdateOffer } from '../core/serial'
import { splitParagraphs } from '../core/paragraphs'
import { computeBookSpan, paragraphSpan, seekPosition, positionLabel, type BookSpan } from '../core/position'

export type ReaderStatus = 'empty' | 'loading' | 'reading' | 'error'

/** 只要能给出文件名与字节，File / 测试替身都行 */
export interface OpenableFile {
  name: string
  size?: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface UseReaderOptions {
  confirmUpdate?: (offer: UpdateOffer) => boolean
  library?: Library
  now?: () => number
  /** 「刚发生了什么」的记账处（N4）：状况报给它，别自己开一条通道 */
  notices?: NoticeBoard
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

/** 状况可能同时成立（比如存不下 + 看着像乱码）：一起说，别互相顶掉 */
function conditions(...texts: readonly (string | null)[]): string | null {
  const parts = texts.filter((text): text is string => Boolean(text))
  return parts.length ? parts.join(' ') : null
}

/**
 * A 块的地基：打开 TXT → 正文上屏 → 记住这本书 → 记住读到哪儿。
 * 不碰 DOM 滚动，界面负责把「视口坐标」算成段落锚点后回传。
 */
export function useReader(options: UseReaderOptions = {}) {
  const library = options.library ?? createLibrary()
  const now = options.now ?? (() => Date.now())
  const notices = options.notices ?? createNoticeBoard()

  const status = ref<ReaderStatus>('empty')
  const removed = ref(false)
  const errorMessage = ref('')
  const book = ref<LoadedBook | null>(null)
  const chapterIndex = ref(0)
  /** 当前章节的段落锚点（A4）：恢复用，也随滚动更新（B6 的全书百分比要看它） */
  const anchorIndex = ref(0)
  /** 原始字节 + 是否手动指定过编码（B1） */
  const rawBytes = ref<Uint8Array | null>(null)
  const encodingLocked = ref(false)
  /** 正文换过一次就自增：界面据此重新落位（换书、换编码都会变） */
  const revision = ref(0)
  let stored: StoredBook | null = null
  /** 用户真实待过的位置：换编码重排章节时用它还原，别被换坏的解码结果顶掉 */
  let anchorMemory: Location | null = null
  const offset = ref(0)
  const current = computed<Location>(() => ({
    chapterIndex: chapterIndex.value, paragraphIndex: anchorIndex.value,
    ...(offset.value ? { offset: offset.value } : {}),
  }))
  const frozen = ref<Location | null>(null)
  const reviewing = computed(() => !!frozen.value)
  const main = computed(() => frozen.value ?? current.value)
  const searchLimit = computed(() => precedes(current.value, main.value) ? current.value : main.value)
  const snapshots = ref<Snapshot[]>([])
  const daysAway = ref(0)
  let lastSaved: Snapshot | null = null
  const past = ref<Location[]>([])
  const future = ref<Location[]>([])

  function resetNavigation(progress: ReadingProgress | null) {
    frozen.value = null
    past.value = []
    future.value = []
    snapshots.value = progress?.snapshots ?? []
    lastSaved = progress ? { ...current.value, updatedAt: progress.updatedAt } : null
    daysAway.value = progress?.updatedAt ? Math.max(0, Math.floor((now() - progress.updatedAt) / 86400000)) : 0
  }

  const chapters = computed(() => book.value?.chapters ?? [])
  const chapter = computed(() => chapters.value[chapterIndex.value] ?? null)
  /**
   * C4 连续阅读要一次渲染好几章，段落按章切好缓存在这儿；
   * 只依赖书与编码（revision），滚动、改字号都不会重切。
   */
  const cache = new WeakMap<LoadedBook['chapters'][number], string[]>()
  function paragraphsOf(index: number): string[] {
    const chapter = chapters.value[index]
    if (!chapter) return []
    let lines = cache.get(chapter)
    if (!lines) {
      lines = splitParagraphs(chapter.content)
      cache.set(chapter, lines)
    }
    return lines
  }
  const paragraphs = computed(() => paragraphsOf(chapterIndex.value))
  const chapterParagraphs = computed(() => chapters.value.map((_, i) => paragraphsOf(i)))
  const hasPrev = computed(() => chapterIndex.value > 0)
  const hasNext = computed(() => chapterIndex.value < chapters.value.length - 1)
  const encoding = computed<Encoding>(() => book.value?.encoding ?? 'utf-8')
  const canSwitchEncoding = computed(() => Boolean(rawBytes.value?.length))
  const span = computed(() => computeBookSpan(chapters.value))
  const spans = new WeakMap<string[], BookSpan>()
  function spanOf(index: number) {
    const lines = paragraphsOf(index)
    let result = spans.get(lines)
    if (!result) {
      result = paragraphSpan(lines)
      spans.set(lines, result)
    }
    return result
  }

  function preview(fraction: number) {
    return seekPosition(span.value, fraction, spanOf)
  }

  const fraction = computed(() => {
    const { offsets, total } = span.value
    if (!total) return 0
    const i = chapterIndex.value
    const start = offsets[i]
    const length = (offsets[i + 1] ?? total) - start
    const local = spanOf(i)
    const char = (local.offsets[anchorIndex.value] ?? 0) + offset.value
    return (start + length * char / Math.max(1, local.total)) / total
  })
  const percent = computed(() => {
    // 保留末章最后一个短段落的完读提示，长段按实际字符位置显示。
    const last = paragraphs.value.length - 1
    if (!hasNext.value && last >= 0 && anchorIndex.value === last &&
        paragraphs.value[last].length <= 40) return 100
    return Math.round(fraction.value * 100)
  })
  const chapterLabel = computed(() =>
    positionLabel(chapterIndex.value, chapters.value.length, percent.value),
  )
  const encodingLabel = computed(() => ENCODING_LABELS[encoding.value])

  /** 只动内存状态：切章 / 恢复锚点由界面按 anchorIndex 完成 */
  function show(loaded: LoadedBook, progress: ReadingProgress | null): void {
    book.value = loaded
    const last = Math.max(0, loaded.chapters.length - 1)
    chapterIndex.value = progress ? Math.min(Math.max(progress.chapterIndex, 0), last) : 0
    const maxParagraph = Math.max(
      0,
      splitParagraphs(loaded.chapters[chapterIndex.value]?.content ?? '').length - 1,
    )
    anchorIndex.value = progress ? Math.min(Math.max(progress.paragraphIndex, 0), maxParagraph) : 0
    offset.value = Math.min(progress?.offset ?? 0, paragraphs.value[anchorIndex.value]?.length ?? 0)
    status.value = 'reading'
    errorMessage.value = ''
    revision.value++
  }

  function progressOf(loaded: LoadedBook): Promise<ReadingProgress | null> {
    return library.migrateLegacyProgress({ id: loaded.id, name: loaded.name, size: loaded.size })
  }

  /** 把这本书存到本机（A3）；存不下不致命，本次照读——返回该说的话，交给记账处 */
  async function remember(loaded: LoadedBook): Promise<string | null> {
    if (removed.value) return '本书已从书库删除，这次阅读不再保存。'
    const previous = stored
    try {
      const stamp = now()
      const record: StoredBook = {
        id: loaded.id,
        name: loaded.name,
        size: loaded.size,
        encoding: loaded.encoding,
        text: loaded.text,
        addedAt: previous?.addedAt ?? stamp,
        lastOpenedAt: stamp,
        bytes: loaded.bytes,
        encodingLocked: encodingLocked.value,
      }
      await library.saveBook(record)
      await library.setLastBook(loaded.id)
      stored = record
      return (await library.storageKind()) === 'memory' ? '浏览器存储不可用，关闭后会丢失，请及时备份。' : null
    } catch (error) {
      const reason = error instanceof StorageFullError ? error.message : messageOf(error)
      return `本书没能存到本机（${reason}），这次照常读，下次打开需要重新选文件。`
    }
  }

  /** 从文件打开（A2）：识别编码 → 解码 → 切章 → 存本机 → 恢复进度 */
  async function openFile(file: OpenableFile): Promise<void> {
    status.value = 'loading'
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!bytes.length) throw new Error('文件是空的')
      const previous = await library.getBook(computeBookId(bytes)).catch(() => null)
      // 上次手动选过编码就沿用（B1），别再让自动识别顶掉用户的选择
      const loaded = loadBookFromBytes(file.name, bytes, previous?.encodingLocked ? previous.encoding : undefined)
      if (!previous && options.confirmUpdate) {
        const inherited = await inheritSerial(library, loaded, book.value?.id, options.confirmUpdate, now())
        if (inherited) notices.flash('已继承进度和书签，旧版仍在最近打开中')
      }
      rawBytes.value = bytes
      encodingLocked.value = Boolean(previous?.encodingLocked)
      removed.value = false
      stored = previous
      const progress = await progressOf(loaded)
      show(loaded, progress)
      resetNavigation(progress)
      anchorMemory = current.value
      const failure = await remember(loaded)
      notices.setNotice(
        conditions(
          failure,
          looksGarbled(loaded.text) ? '正文看着像乱码，去「排版」里手动换个编码试试。' : null,
        ),
      )
    } catch (error) {
      errorMessage.value = messageOf(error)
      status.value = 'error'
    }
  }

  /** 从本机取出的一本书上屏（C5 换书与 A3 自动回到上次那本共用这条） */
  async function loadStored(record: StoredBook): Promise<void> {
    removed.value = false
    stored = record
    rawBytes.value = record.bytes?.length ? record.bytes : null
    encodingLocked.value = Boolean(record.encodingLocked)
    const loaded = record.bytes?.length
      ? loadBookFromBytes(record.name, record.bytes, record.encoding)
      : bookFromText(record)
    const progress = await progressOf(loaded)
    show(loaded, progress)
    resetNavigation(progress)
    anchorMemory = current.value
    // 重开这本书，视作一次打开，让「最近」顺序保持正确
    notices.setNotice(await remember(loaded))
  }

  /** 启动时自动回到上次那本书（A3） */
  async function restoreLastBook(): Promise<void> {
    status.value = 'loading'
    try {
      const last = await library.getLastBook()
      if (!last) {
        status.value = 'empty'
        return
      }
      await loadStored(last)
    } catch (error) {
      errorMessage.value = messageOf(error)
      status.value = 'error'
    }
  }

  /** C5：从「最近打开」里挑一本接着读 */
  async function openStored(id: string): Promise<void> {
    status.value = 'loading'
    try {
      const record = await library.getBook(id)
      if (!record) throw new Error('这本书已经不在本机了')
      await loadStored(record)
    } catch (error) {
      errorMessage.value = messageOf(error)
      status.value = 'error'
    }
  }

  /**
   * B1：手动切换编码。用原始字节重解码再切章，章节 / 段落锚点尽量保持原位，
   * 换完把新结果存回本机，下次打开直接用它。
   */
  async function setEncoding(next: Encoding): Promise<void> {
    const bytes = rawBytes.value
    const active = book.value
    if (!bytes?.length || !active || active.encoding === next) return
    const memory = anchorMemory ?? {
      chapterIndex: chapterIndex.value,
      paragraphIndex: anchorIndex.value,
    }
    const loaded = loadBookFromBytes(active.name, bytes, next)
    encodingLocked.value = true
    show(loaded, { ...memory, updatedAt: now() })
    const failure = await remember(loaded)
    notices.setNotice(
      conditions(failure, looksGarbled(loaded.text) ? '这个编码下还是乱码，再换一个试试。' : null),
    )
  }

  /** A4：记住当前章节与段落锚点 */
  function rememberPosition(paragraphIndex: number): void {
    if (!book.value) return
    offset.value = 0
    anchorIndex.value = Math.max(0, Math.floor(paragraphIndex))
    anchorMemory = current.value
    persistProgress()
  }

  /** 位置写盘：带上章节总数与百分比，C5 的最近打开列表直接显示 */
  function persistProgress(checkpoint = false): void {
    if (!book.value || removed.value || reviewing.value) return
    const stamp = now()
    if (lastSaved && (checkpoint || new Date(lastSaved.updatedAt).toDateString() !== new Date(stamp).toDateString())) {
      const previous = lastSaved
      snapshots.value = [previous, ...snapshots.value.filter(p => p.chapterIndex !== previous.chapterIndex ||
        p.paragraphIndex !== previous.paragraphIndex || p.offset !== previous.offset)].slice(0, MAX_SNAPSHOTS)
    }
    lastSaved = { ...current.value, updatedAt: stamp }
    void library.saveProgress(book.value.id, {
      ...lastSaved, chapterCount: chapters.value.length, percent: percent.value,
      ...(snapshots.value.length ? { snapshots: snapshots.value } : {}),
    })
  }

  function setPosition(nextChapter: number, nextParagraph: number, char = 0, checkpoint = false) {
    if (!book.value) return
    const chapter = clampChapter(nextChapter)
    if (chapter === null) return
    const paragraph = clampParagraph(chapter, nextParagraph)
    const nextOffset = Math.max(0, Math.min(char, paragraphsOf(chapter)[paragraph]?.length ?? 0))
    if (chapter === chapterIndex.value && paragraph === anchorIndex.value && nextOffset === offset.value) return
    chapterIndex.value = chapter
    anchorIndex.value = paragraph
    offset.value = nextOffset
    anchorMemory = current.value
    persistProgress(checkpoint)
  }

  function land(point: Location) {
    setPosition(point.chapterIndex, point.paragraphIndex, point.offset, Math.abs(point.chapterIndex - chapterIndex.value) > 1)
    revision.value++
  }

  function jumpTo(chapter: number, paragraph: number, char = 0) {
    if (!book.value) return
    past.value = [...past.value.slice(-49), current.value]
    future.value = []
    land({ chapterIndex: chapter, paragraphIndex: paragraph, offset: char })
  }

  function travel(from: Location[], to: Location[]) {
    const point = from.pop()
    if (!point) return
    to.push(current.value)
    land(point)
  }

  function review(point: Location) {
    if (!frozen.value) {
      frozen.value = current.value
      past.value = []
    }
    jumpTo(point.chapterIndex, point.paragraphIndex, point.offset)
  }

  function resume() {
    if (!frozen.value) return
    land(frozen.value)
    frozen.value = null
    past.value = []
    future.value = []
  }

  function continueHere() {
    if (!frozen.value) return
    frozen.value = null
    persistProgress(true)
    past.value = []
    future.value = []
  }

  function clampChapter(index: number): number | null {
    const last = chapters.value.length - 1
    if (last < 0) return null
    return Math.min(Math.max(Math.floor(index), 0), last)
  }

  function clampParagraph(chapter: number, index: number): number {
    const maxParagraph = Math.max(0, (paragraphsOf(chapter).length) - 1)
    return Math.min(Math.max(Math.floor(index), 0), maxParagraph)
  }

  function goToChapter(index: number): void {
    jumpTo(index, 0)
  }

  return {
    status,
    removed,
    current, offset, main, searchLimit, reviewing, snapshots, daysAway,
    review, resume, continueHere,
    canBack: computed(() => past.value.length > 0),
    canForward: computed(() => future.value.length > 0),
    back: () => travel(past.value, future.value),
    forward: () => travel(future.value, past.value),
    errorMessage,
    book,
    chapters,
    chapter,
    chapterIndex,
    anchorIndex,
    revision,
    paragraphs,
    paragraphsOf,
    chapterParagraphs,
    hasPrev,
    hasNext,
    chapterLabel,
    percent, fraction, preview,
    encoding,
    encodingLabel,
    canSwitchEncoding,
    encodingLocked,
    openFile,
    restoreLastBook,
    openStored,
    setEncoding,
    rememberPosition,
    setPosition,
    jumpTo,
    goToChapter,
    nextChapter: () => {
      if (chapterIndex.value < chapters.value.length - 1) jumpTo(chapterIndex.value + 1, 0)
    },
    prevChapter: () => {
      if (chapterIndex.value > 0) jumpTo(chapterIndex.value - 1, 0)
    },
  }
}

export type Reader = ReturnType<typeof useReader>

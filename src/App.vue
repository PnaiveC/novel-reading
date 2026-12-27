<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import RecapPanel from './components/RecapPanel.vue'
import ArchiveTools from './components/ArchiveTools.vue'
import BookmarkPanel from './components/BookmarkPanel.vue'
import RecentPanel from './components/RecentPanel.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import ShortcutPanel from './components/ShortcutPanel.vue'
import TocPanel from './components/TocPanel.vue'
import type { Bookmark } from './core/bookmarks'
import SearchPanel from './components/SearchPanel.vue'
import type { Location } from './core/search'
import { useBookmarks } from './composables/useBookmarks'
import { createLibrary, type BookSummary, type Library } from './core/library'
import type { Encoding } from './core/encoding'
import { FONT_STACKS } from './core/settings'
import type { ShortcutActionId } from './core/shortcuts'
import { nextTheme, resolveTheme, systemPrefersDark, watchSystemTheme } from './core/theme'
import { useReader } from './composables/useReader'
import { useSettings } from './composables/useSettings'
import { useShortcuts } from './composables/useShortcuts'
import { useNotices } from './composables/useNotices'
import { useUiPrefs } from './composables/useUiPrefs'
import { createReadingViewport, type ChapterWindow, type ReadingViewport } from './reader/viewport'

const props = defineProps<{ library?: Library }>()

const library = props.library ?? createLibrary()

/** N4：「刚发生了什么」只有这一处记账——浮层绑 receipt，状态栏绑 notice */
const { notice, receipt, flash, board: notices } = useNotices()

const reader = useReader({
  library, notices,
  confirmUpdate: ({ from, to, before, after, marks }) => window.confirm(
    `《${to}》在《${from}》的基础上追加了正文（${before} → ${after} 章）。\n` +
    `继承进度和 ${marks} 条书签吗？旧版仍会保留。取消将作为新书打开。`,
  ),
})
const {
  status,
  errorMessage,
  book,
  chapters,
  chapter,
  chapterIndex,
  anchorIndex, offset, reviewing, daysAway, main, snapshots, canBack, canForward,
  revision,
  hasPrev,
  hasNext,
  chapterLabel,
  encoding,
  encodingLabel,
  canSwitchEncoding,
  paragraphsOf,
  chapterParagraphs,
  openFile,
  restoreLastBook,
  openStored,
  setEncoding,
  setPosition,
  jumpTo,
  nextChapter,
  prevChapter,
} = reader

const {
  settings, update: updateSettings, reset: resetSettings, individual, setIndividual,
  presets, savePreset, removePreset, replace: replaceSettings,
} = useSettings(() => book.value?.id)
const { bindings: shortcuts, setKey, reset: resetShortcuts, match, hint } = useShortcuts()
const { prefs, update: updatePrefs, toggleImmersive } = useUiPrefs()

const scrollEl = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const dragging = ref(false)
const tocOpen = ref(false)
const settingsOpen = ref(false)
const sheet = ref<'recent' | 'bookmarks' | 'shortcuts' | 'search' | 'recap' | null>(null)
const archiveBusy = ref(false)
const recentBooks = ref<BookSummary[]>([])
const { bookmarks, addBookmark, dropBookmark } = useBookmarks(library, reader, flash)
const systemDark = ref(systemPrefersDark())
const revealTop = ref(false)
const revealBottom = ref(false)

/** C4：连着渲染的章节窗口（阅读视口通知过来，这里只是镜像给模板用） */
const windowRange = ref<ChapterWindow>({ start: 0, end: 0 })

const immersive = computed(() => prefs.value.immersive)
const barVisible = computed(
  () => !immersive.value || revealTop.value || tocOpen.value || settingsOpen.value || sheet.value !== null,
)
const seek = ref<number | null>(null)
const destination = computed(() => {
  if (seek.value === null) return null
  const point = reader.preview(seek.value / 10000)
  const line = paragraphsOf(point.chapterIndex)[point.paragraphIndex] ?? ''
  return { ...point, excerpt: line.slice(point.offset, point.offset + 48) }
})

function cancelSeek() {
  seek.value = null
}

function confirmSeek() {
  const target = destination.value
  if (!target) return
  cancelSeek()
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
  jumpTo(target.chapterIndex, target.paragraphIndex, target.offset)
}

const statusVisible = computed(
  () =>
    !immersive.value ||
    seek.value !== null || revealBottom.value ||
    sheet.value !== null ||
    Boolean(notice.value) ||
    Boolean(receipt.value),
)

const renderedChapters = computed(() => {
  const total = chapters.value.length
  if (!total) return []
  const start = Math.min(Math.max(windowRange.value.start, 0), total - 1)
  const end = Math.min(Math.max(windowRange.value.end, start), total - 1)
  const list: number[] = []
  for (let index = start; index <= end; index++) list.push(index)
  return list
})

/** 排版设置落到 CSS 变量（B4）：改一下立刻生效，不用重建正文 */
const readerStyle = computed(() => ({
  '--reader-font': FONT_STACKS[settings.value.fontFamily],
  '--reader-size': `${settings.value.fontSize}px`,
  '--reader-line': String(settings.value.lineHeight),
  '--reader-width': `${settings.value.maxWidth}em`,
  '--reader-para-gap': `${settings.value.paragraphSpacing}em`,
  '--reader-indent': `${settings.value.indent}em`,
}))

const keysHint = computed(
  () =>
    `${hint('prevChapter')} / ${hint('nextChapter')} 翻章 · ${hint('pageDown')} 翻页 · ` +
    `${hint('toc')} 目录 · ${hint('settings')} 排版 · ${hint('bookmark')} 书签 · ${hint('recent')} 最近`,
)

/* ------------------------------------------------------------------ C1 主题 */

const resolvedTheme = computed(() => resolveTheme(settings.value.theme, systemDark.value))

watchEffect(() => {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = resolvedTheme.value
  document.documentElement.style.colorScheme = resolvedTheme.value === 'dark' ? 'dark' : 'light'
})

let stopSystemTheme: () => void = () => {}

/* ------------------------------------------------------------------ 位置与连读 */

/**
 * N1：阅读视口。测量、章节窗口、滚动补偿、位置反推都在 module 里，
 * 这一层只接线——它的两个出口接回 useReader（位置落盘）与模板（渲染哪几章）。
 */
let viewport: ReadingViewport | null = null

watch(
  scrollEl,
  (el, _previous, onCleanup) => {
    if (!el) return
    const instance = createReadingViewport({
      container: el,
      chapterCount: () => chapters.value.length,
      afterRender: () => nextTick(),
    })
    viewport = instance
    let width = el.clientWidth
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (width === el.clientWidth) return
      width = el.clientWidth
      void instance.jumpTo(chapterIndex.value, anchorIndex.value, offset.value)
    })
    observer?.observe(el)
    const stopWindow = instance.onWindowChange((next) => {
      windowRange.value = next
    })
    const stopPosition = instance.onPosition((position) => {
      setPosition(position.chapterIndex, position.paragraphIndex, position.offset)
    })
    void instance.jumpTo(chapterIndex.value, anchorIndex.value, offset.value)
    onCleanup(() => {
      observer?.disconnect()
      stopWindow()
      stopPosition()
      instance.destroy()
      if (viewport === instance) viewport = null
    })
  },
  { flush: 'post' },
)

function flushPosition(): void {
  viewport?.syncPosition()
}

const speed = ref(40)
const running = ref(false)
let frame = 0

function stopScroll() {
  running.value = false
  cancelAnimationFrame(frame)
}

function pauseScroll() {
  if (!running.value) return
  stopScroll()
  flushPosition()
}

function manualInput(event: Event) {
  if (event.type === 'pointerdown') {
    pausedByTouch = running.value || seek.value !== null
    if (!(event.target instanceof Element && event.target.closest('.seek'))) cancelSeek()
  }
  if (event.type === 'wheel') cancelSeek()
  if (event.target instanceof Element && event.target.closest('.auto-scroll')) {
    if (event.type !== 'wheel' && (!(event instanceof KeyboardEvent) || event.target instanceof HTMLInputElement ||
        event.key === 'Enter' || event.key === ' ')) return
  }
  pauseScroll()
}

const blocked = computed(() => status.value !== 'reading' || !!sheet.value ||
  tocOpen.value || settingsOpen.value || dragging.value)
watch([book, revision], cancelSeek)
watch(blocked, value => {
  if (value) {
    pauseScroll()
    cancelSeek()
  }
}, { flush: 'sync' })
// 跳转已经设置了新位置，此时不能再把旧 DOM 的位置写回。
watch([revision, book, scrollEl], stopScroll, { flush: 'sync' })

function toggleScroll() {
  if (running.value) return pauseScroll()
  if (blocked.value || document.hidden || !viewport) return
  running.value = true
  let previous = performance.now()
  function tick(now: number) {
    if (!running.value) return
    const elapsed = Math.max(0, now - previous)
    previous = now
    if (!viewport?.advance(elapsed / 1000, speed.value)) return stopScroll()
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') {
    cancelSeek()
    stopScroll()
    flushPosition()
  }
}

watch([() => book.value?.id, revision], async () => {
  if (status.value !== 'reading') return
  await viewport?.jumpTo(chapterIndex.value, anchorIndex.value, offset.value)
})

// 字号、页宽及目录挤压会重排前文，重新对齐到原段落。
watch(() => Object.values(readerStyle.value).join('|'), () => {
  if (status.value === 'reading') void viewport?.jumpTo(chapterIndex.value, anchorIndex.value, offset.value)
}, { flush: 'post' })

watch(chapters, () => {
  const last = Math.max(0, chapters.value.length - 1)
  if (chapterIndex.value > last) chapterIndex.value = last
})

/* ------------------------------------------------------------------ 面板 */

/** 目录宽度：拖动中只改本地状态，松手才落盘 */
const tocWidth = ref(prefs.value.tocWidth)

function pickChapter(index: number) {
  if (window.innerWidth <= 720) tocOpen.value = false
  jumpTo(index, 0)
}

function dragToc(width: number): void {
  tocWidth.value = width
}

function saveTocWidth(width: number): void {
  tocWidth.value = width
  updatePrefs({ tocWidth: width })
}

const searchText = ref('')
const origin = ref<Location>({ chapterIndex: 0, paragraphIndex: 0 })
const welcome = ref(false)
watch([chapterIndex, anchorIndex], () => { welcome.value = false })
watch(book, () => { welcome.value = daysAway.value >= 7 && !reviewing.value }, { flush: 'post' })

function startSearch() {
  flushPosition()
  const selection = window.getSelection()
  searchText.value = selection?.anchorNode && scrollEl.value?.contains(selection.anchorNode)
    ? selection.toString().trim().slice(0, 80) : ''
  origin.value = reader.searchLimit.value
  openSheet('search')
}

function visit(point: Location) {
  welcome.value = false
  sheet.value = null
  reader.review(point)
}

function openSheet(next: 'recent' | 'bookmarks' | 'shortcuts' | 'search' | 'recap'): void {
  if (sheet.value === next) {
    sheet.value = null
    return
  }
  if (next === 'recap') {
    flushPosition()
    welcome.value = false
  }
  sheet.value = next
  if (next === 'recent') void refreshRecent()
}

async function refreshRecent(): Promise<void> {
  try {
    recentBooks.value = await library.listBooks()
  } catch {
    recentBooks.value = []
  }
}

async function openRecentBook(id: string): Promise<void> {
  sheet.value = null
  await openStored(id)
}

async function dropBook(id: string): Promise<void> {
  const current = book.value?.id === id
  try {
    // 一次删掉这本书的全部足迹：正文 / 索引 / 进度 / 书签 / 上次打开指针
    await library.removeBook(id)
    if (current) reader.removed.value = true
    await refreshRecent()
    flash(current ? '已从本机删掉这本，本次阅读不受影响，下次打开要重新选文件' : '已从本机删掉这本')
  } catch (error) {
    flash(`删不掉：${error instanceof Error ? error.message : String(error)}`)
  }
}

function pickBookmark(bookmark: Bookmark): void {
  sheet.value = null
  jumpTo(bookmark.chapterIndex, bookmark.paragraphIndex)
}

function cycleTheme(): void {
  const next = nextTheme(settings.value.theme)
  updateSettings({ theme: next, colors: undefined })
  const label = resolvedTheme.value === 'dark' ? '夜间' : resolvedTheme.value === 'sepia' ? '护眼' : '日间'
  flash(next === 'auto' ? `主题：跟随系统（当前${label}）` : `主题：${label}`)
}

/** 改键的结果统一回一句：成了说「目录 → k」，没成说占着这个键的是谁 */
function applyShortcut(id: ShortcutActionId, key: string): boolean {
  const result = setKey(id, key)
  flash(result.message)
  return result.ok
}

function resetShortcutKeys(): void {
  resetShortcuts()
  flash('已恢复默认键位')
}

/* ------------------------------------------------------------------ C2 沉浸模式 */

function onPointerMove(event: MouseEvent): void {
  if (!immersive.value) return
  const height = window.innerHeight || 0
  revealTop.value = event.clientY <= 64
  revealBottom.value = height > 0 && event.clientY >= height - 56
}

let pausedByTouch = false
let tap: PointerEvent | null = null
const interactive = 'a,button,input,select,textarea,label,summary,[contenteditable],[role="button"],[role="link"],[tabindex]'

function protectedTarget(event: PointerEvent) {
  return (event.target instanceof Element && event.target.closest(interactive)) ||
    window.getSelection()?.toString() || blocked.value
}

function beginTap(event: PointerEvent) {
  tap = event.pointerType === 'touch' && event.isPrimary && !pausedByTouch &&
    !protectedTarget(event) ? event : null
}

function trackTap(event: PointerEvent) {
  if (tap && Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) > 10) tap = null
}

function finishTap(event: PointerEvent) {
  trackTap(event)
  const start = tap
  tap = null
  if (!start || start.pointerId !== event.pointerId || event.timeStamp - start.timeStamp > 350 ||
      protectedTarget(event) || !scrollEl.value) return
  const rect = scrollEl.value.getBoundingClientRect()
  const x = (event.clientX - rect.left) / rect.width
  if (x < 1 / 3 || x > 2 / 3) viewport?.turnPage(x < 0.5 ? -1 : 1)
  else if (immersive.value) revealTop.value = revealBottom.value = !revealTop.value
}

function onPointerLeave(): void {
  revealTop.value = false
  revealBottom.value = false
}

function onEncodingChange(value: Encoding): void {
  void setEncoding(value)
}

watch(immersive, (on) => {
  if (!on) return
  revealTop.value = false
  revealBottom.value = false
})

/* ------------------------------------------------------------------ 快捷键 */

function runAction(id: ShortcutActionId): void {
  switch (id) {
    case 'prevChapter':
      prevChapter()
      break
    case 'nextChapter':
      nextChapter()
      break
    case 'pageDown':
      viewport?.turnPage(1)
      break
    case 'pageUp':
      viewport?.turnPage(-1)
      break
    case 'chapterStart':
      viewport?.chapterStart()
      break
    case 'chapterEnd':
      viewport?.chapterEnd()
      break
    case 'toc':
      tocOpen.value = !tocOpen.value
      settingsOpen.value = false
      sheet.value = null
      break
    case 'settings':
      settingsOpen.value = !settingsOpen.value
      tocOpen.value = false
      sheet.value = null
      break
    case 'bookmark':
      addBookmark()
      break
    case 'bookmarks':
      openSheet('bookmarks')
      break
    case 'search':
      startSearch()
      break
    case 'recent':
      openSheet('recent')
      break
    case 'theme':
      cycleTheme()
      break
    case 'immersive':
      toggleImmersive()
      break
    default:
      break
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (seek.value !== null) {
    if (event.key === 'Escape' || (event.key === 'Enter' && event.target instanceof HTMLInputElement)) {
      event.preventDefault()
      if (event.key === 'Escape') cancelSeek()
      else confirmSeek()
    }
    return
  }
  if (event.target instanceof Element && event.target.closest('.auto-scroll') &&
      ['Enter', ' '].includes(event.key)) return
  if (archiveBusy.value) return
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  if (event.altKey || event.ctrlKey || event.metaKey) return

  if (event.key === 'Escape') {
    event.preventDefault()
    if (sheet.value) sheet.value = null
    else if (tocOpen.value || settingsOpen.value) {
      tocOpen.value = false
      settingsOpen.value = false
    } else if (reviewing.value) reader.resume()
    else if (immersive.value) toggleImmersive()
    return
  }

  if (status.value !== 'reading' || sheet.value === 'search' || sheet.value === 'recap') return
  const action = match(event)
  if (!action) return
  event.preventDefault()
  runAction(action)
}

/* ------------------------------------------------------------------ 打开文件 */

function openPicker(): void {
  fileInput.value?.click()
}

async function importFile(file?: File) {
  if (!file || archiveBusy.value || status.value === 'loading') return
  sheet.value = null
  if (/\.json$/i.test(file.name)) {
    openSheet('recent')
    flash('请点击「恢复备份」选择 JSON 文件')
    return
  }
  await openFile(file)
}

async function onPick(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  await importFile(file)
}

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false
  if (archiveBusy.value) return
  const file = event.dataTransfer?.files?.[0]
  await importFile(file)
}

onMounted(() => {
  stopSystemTheme = watchSystemTheme((dark) => {
    systemDark.value = dark
  })
  window.addEventListener('pointerdown', manualInput, true)
  window.addEventListener('click', manualInput, true)
  window.addEventListener('keydown', manualInput, true)
  window.addEventListener('wheel', manualInput, true)
  window.addEventListener('pagehide', pauseScroll, true)
  window.addEventListener('blur', cancelSeek)
  window.addEventListener('blur', pauseScroll)
  window.addEventListener('beforeunload', flushPosition)
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('visibilitychange', onVisibilityChange)
  void restoreLastBook()
})

onBeforeUnmount(() => {
  stopSystemTheme()
  viewport?.destroy()
  stopScroll()
  window.removeEventListener('pointerdown', manualInput, true)
  window.removeEventListener('click', manualInput, true)
  window.removeEventListener('keydown', manualInput, true)
  window.removeEventListener('wheel', manualInput, true)
  window.removeEventListener('pagehide', pauseScroll, true)
  window.removeEventListener('blur', cancelSeek)
  window.removeEventListener('blur', pauseScroll)
  window.removeEventListener('beforeunload', flushPosition)
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
  <div
    class="app"
    :class="{
      immersive,
      pinned: tocOpen || settingsOpen,
      'reveal-top': revealTop,
      'reveal-bottom': revealBottom,
    }"
    :style="readerStyle"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="onDrop"
    @mousemove="onPointerMove"
    @mouseleave="onPointerLeave"
  >
    <input
      ref="fileInput"
      class="file-input"
      type="file"
      accept=".txt,text/plain"
      @change="onPick"
    />

    <template v-if="status === 'reading'">
      <header class="bar" :class="{ hidden: !barVisible }">
        <button
          class="nav toggler"
          :class="{ on: tocOpen }"
          :title="`目录（${hint('toc')}）`"
          @click="runAction('toc')"
        >
          目录
        </button>
        <button class="nav" :disabled="!hasPrev" :title="`上一章（${hint('prevChapter')}）`" @click="prevChapter()">
          上一章
        </button>
        <button class="nav" :disabled="!hasNext" :title="`下一章（${hint('nextChapter')}）`" @click="nextChapter()">
          下一章
        </button>
        <div class="where">
          <span class="book-name">{{ book?.name }}</span>
          <span class="chapter-name">{{ chapter?.title }}</span>
        </div>
        <button class="nav" :title="'搜索与回顾（' + hint('search') + '）'" @mousedown.prevent @click="startSearch">搜索</button>
        <button
          class="nav toggler"
          :title="`书签列表（${hint('bookmarks')}）；加书签 ${hint('bookmark')}`"
          @click="runAction('bookmarks')"
        >
          书签<span v-if="bookmarks.length" class="count">{{ bookmarks.length }}</span>
        </button>
        <button
          class="nav toggler"
          :class="{ on: settingsOpen }"
          :title="`排版与设置（${hint('settings')}）`"
          @click="runAction('settings')"
        >
          排版
        </button>
        <button class="nav toggler" :title="`最近打开（${hint('recent')}）`" @click="runAction('recent')">
          最近
        </button>
        <button class="nav" @click="openSheet('recap')">回顾</button>
        <button class="open" @click="openPicker">换一本</button>
      </header>

      <div v-if="welcome && !sheet" class="welcome">
        <button class="nav" @click="openSheet('recap')">已离开 {{ daysAway }} 天 · 回顾前文</button>
        <button class="nav" @click="welcome = false">继续阅读</button>
      </div>
      <div class="body">
        <TocPanel
          v-if="tocOpen"
          :chapters="chapters"
          :current="chapterIndex"
          :hide-future="prefs.hideFuture"
          @privacy="updatePrefs({ hideFuture: $event })"
          :book-name="book?.name"
          :width="tocWidth"
          @pick="pickChapter"
          @resize="dragToc"
          @resize-end="saveTocWidth"
          @close="tocOpen = false"
        />

        <div class="column">
          <SettingsPanel
            v-if="settingsOpen"
            :settings="settings"
            :individual="individual"
            :presets="presets"
            :resolved-theme="resolvedTheme"
            @scope="setIndividual"
            @save="savePreset"
            @remove="removePreset"
            @apply="replaceSettings"
            :encoding="encoding"
            :encoding-label="encodingLabel"
            :can-switch-encoding="canSwitchEncoding"
            :immersive="immersive"
            @update="updateSettings"
            @encoding="onEncodingChange"
            @immersive="toggleImmersive"
            @shortcuts="openSheet('shortcuts')"
            @reset="resetSettings"
            @close="settingsOpen = false"
          />

          <main ref="scrollEl" class="reader"
            :style="{ backgroundColor: settings.colors?.background, color: settings.colors?.text }"
            @pointerdown="beginTap" @pointermove="trackTap" @pointercancel="tap = null" @pointerup="finishTap">
            <article class="page">
              <section
                v-for="index in renderedChapters"
                :key="index"
                class="chapter"
                :data-chapter="index"
              >
                <h1 class="chapter-title">{{ chapters[index]?.title }}</h1>
                <p
                  v-for="(textItem, pIndex) in paragraphsOf(index)"
                  :key="pIndex"
                  :data-p="pIndex"
                  class="para"
                >
                  {{ textItem }}
                </p>
              </section>
              <p v-if="windowRange.end >= chapters.length - 1" class="tail">
                <button v-if="hasNext" class="nav" @click="nextChapter()">下一章 →</button>
                <span v-else class="end">— 全书完 —</span>
              </p>
            </article>
          </main>

          <footer class="status" :class="{ hidden: !statusVisible }">
            <div class="seek" @pointercancel="cancelSeek">
              <input type="range" min="0" max="10000" aria-label="全书进度"
                :aria-valuetext="((seek ?? reader.fraction.value * 10000) / 100).toFixed(2) + '%'"
                :disabled="blocked" :value="seek ?? Math.round(reader.fraction.value * 10000)"
                @input="seek = Number(($event.target as HTMLInputElement).value)" />
              <div v-if="destination && seek !== null" class="preview">
                <strong>{{ reviewing ? '回看 · ' : '' }}{{ (seek / 100).toFixed(2) }}% · {{ chapters[destination.chapterIndex]?.title }} · 第 {{ destination.paragraphIndex + 1 }} 段</strong>
                <p>{{ destination.excerpt }}</p>
                <button class="nav" @click="cancelSeek">取消</button>
                <button class="nav" @click="confirmSeek">跳转</button>
              </div>
            </div>
            <template v-if="!reviewing && (canBack || canForward)">
              <button class="history" aria-label="后退" :disabled="!canBack" @click="reader.back">←</button>
              <button class="history" aria-label="前进" :disabled="!canForward" @click="reader.forward">→</button>
            </template>
            <span class="pos">{{ chapterLabel }}</span>
            <div class="auto-scroll">
              <button class="nav" :disabled="blocked" @click="toggleScroll">
                {{ running ? '暂停滚动' : '自动滚动' }}
              </button>
              <input v-model.number="speed" type="range" min="5" max="150" step="5"
                aria-label="滚动速度" :aria-valuetext="speed + ' 像素每秒'" />
              <span>{{ speed }} px/s</span>
            </div>
            <span class="keys">{{ keysHint }}</span>
            <span v-if="notice" class="notice">⚠ {{ notice }}</span>
          </footer>
        </div>
      </div>
    </template>

    <section v-else-if="status === 'loading'" class="center">
      <p class="muted">正在打开…</p>
    </section>

    <section v-else-if="status === 'error'" class="center">
      <p class="error">打不开这个文件：{{ errorMessage }}</p>
      <button class="primary" @click="openPicker">重新选一个 TXT</button>
      <button class="nav" @click="openSheet('recent')">本机书库与备份</button>
    </section>

    <section v-else class="center">
      <h1 class="title">把 TXT 小说拖进来</h1>
      <p class="muted">或者</p>
      <button class="primary" @click="openPicker">选择文件</button>
      <button class="nav" @click="openSheet('recent')">本机书库与备份</button>
      <p class="fine">
        单文件、断网可用；打开过的书留在本机，下次打开自动回到上次读到的位置，最近读过的几本也能一键接着读。
      </p>
    </section>

    <RecentPanel
      v-if="sheet === 'recent'"
      :books="recentBooks"
      :current-id="book?.id"
      @open="openRecentBook"
      @remove="dropBook"
      @busy="archiveBusy = $event"
      @close="sheet = null"
      v-slot="{ setBusy }"
    >
      <ArchiveTools :library="library" :settings="settings" :count="recentBooks.length"
        :current-id="reader.removed.value ? undefined : book?.id" @busy="setBusy" @refresh="refreshRecent" @settings="replaceSettings" />
    </RecentPanel>

    <SearchPanel v-if="sheet === 'search'" :lines="chapterParagraphs" :chapters="chapters"
      :origin="origin" :initial="searchText" @pick="visit" @close="sheet = null" />
    <RecapPanel v-if="sheet === 'recap'" :main="main" :days="daysAway" :lines="paragraphsOf"
      :chapters="chapters" :snapshots="snapshots" @pick="visit" @close="sheet = null" />
    <div v-if="reviewing && seek === null && !sheet && !settingsOpen && !tocOpen && status === 'reading'"
      class="return">
      <button class="nav" aria-label="后退" :disabled="!canBack" @click="reader.back">←</button>
      <button class="nav" aria-label="前进" :disabled="!canForward" @click="reader.forward">→</button>
      <button class="nav" @click="reader.resume">回到主进度</button>
      <button class="nav" @click="flushPosition(); reader.continueHere()">从这里继续读</button>
    </div>

    <BookmarkPanel
      v-if="sheet === 'bookmarks'"
      :bookmarks="bookmarks"
      :book-name="book?.name"
      @pick="pickBookmark"
      @add="addBookmark"
      @remove="dropBookmark"
      @close="sheet = null"
    />

    <ShortcutPanel
      v-if="sheet === 'shortcuts'"
      :bindings="shortcuts"
      :apply="applyShortcut"
      @reset="resetShortcutKeys"
      @close="sheet = null"
    />

    <div v-if="dragging" class="veil"><span>松手即打开</span></div>
    <!-- 提示浮在最上层：书签面板 / 沉浸模式下也看得见（操作必须有反馈） -->
    <div v-if="receipt" class="toast-float" role="status">{{ receipt }}</div>
   </div>
</template>

<style>
:root,
html[data-theme='light'] {
  --bg: #f6f3ec;
  --fg: #2c2a26;
  --bar: #fbf9f4;
  --panel: #f4f1e9;
  --border: #e3ddd0;
  --muted: #9a9384;
  --faint: #b8b1a3;
  --hover: #ebe6da;
  --active: #e2dccc;
  --accent: #b06a2c;
  --veil: rgba(44, 42, 38, 0.35);
}

html[data-theme='sepia'] {
  --bg: #f3ead7;
  --fg: #3b3225;
  --bar: #f7f0e1;
  --panel: #efe6d1;
  --border: #ded1b4;
  --muted: #9a8b70;
  --faint: #b3a488;
  --hover: #e9ddc5;
  --active: #e0d0ae;
  --accent: #96682c;
  --veil: rgba(59, 50, 37, 0.35);
}

html[data-theme='dark'] {
  --bg: #16181b;
  --fg: #c9c7c3;
  --bar: #1d2024;
  --panel: #1a1d21;
  --border: #2e3237;
  --muted: #8d9298;
  --faint: #6f747a;
  --hover: #24282e;
  --active: #2c323a;
  --accent: #d0a05a;
  --veil: rgba(0, 0, 0, 0.5);
}

html,
body,
#app {
  height: 100%;
  margin: 0;
}

body {
  background: var(--bg, #f6f3ec);
  color: var(--fg, #2c2a26);
  -webkit-font-smoothing: antialiased;
}
</style>

<style scoped>
.app {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg, #f6f3ec);
  color: var(--fg, #2c2a26);
  font-family: 'Noto Serif CJK SC', 'Source Han Serif SC', 'Songti SC', SimSun, Georgia, serif;
}

.file-input {
  display: none;
}

.bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border, #e3ddd0);
  background: var(--bar, #fbf9f4);
  font-size: 14px;
}

/* C2 沉浸模式：工具栏浮在正文上，靠顶 / 靠底才露出来，隐藏时不推挤正文 */
.app.immersive .bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 30;
  transform: translateY(-105%);
  transition: transform 0.16s ease;
}

.app.immersive.reveal-top .bar,
.app.immersive .bar:not(.hidden) {
  transform: none;
}

/* 开着目录 / 排版面板时让工具栏回到正常流里，免得盖住面板 */
.app.immersive.pinned .bar {
  position: static;
  transform: none;
}

.where {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.35;
}

.book-name,
.chapter-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-name {
  color: var(--muted, #9a9384);
  font-size: 12px;
}

.chapter-name {
  font-weight: 600;
}

button {
  font: inherit;
  cursor: pointer;
}

.nav,
.open,
.primary {
  border: 1px solid var(--border, #ddd6c8);
  border-radius: 6px;
  background: var(--bg, #fff);
  color: var(--fg, #4a463d);
  padding: 4px 12px;
}

.nav:disabled {
  opacity: 0.4;
  cursor: default;
}

.nav:hover:not(:disabled),
.open:hover,
.primary:hover {
  border-color: var(--faint, #c8bfae);
}

.nav.toggler.on {
  background: var(--active, #e2dccc);
  border-color: var(--faint, #c8bfae);
}

.count {
  margin-left: 4px;
  color: var(--muted, #9a9384);
  font-size: 11px;
}

.body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.reader {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-behavior: auto;
  /* 窗口补 / 裁章节时，阅读视口自己按锚点元素校正滚动；
     这里关掉浏览器自带的 scroll anchoring 管首屏，视口里还会再设一次，两边不抢 */
  overflow-anchor: none;
}

.page {
  max-width: var(--reader-width, 36em);
  margin: 0 auto;
  padding: 40px 24px 72px;
  font-family: var(--reader-font, inherit);
  font-size: var(--reader-size, 18px);
  line-height: var(--reader-line, 1.9);
}

.chapter + .chapter {
  margin-top: 3em;
  padding-top: 1.5em;
  border-top: 1px solid var(--border, #e3ddd0);
}

.chapter-title {
  margin: 0 0 1.6em;
  font-size: 1.35em;
  font-weight: 600;
  text-align: center;
}

.para {
  margin: 0 0 var(--reader-para-gap, 0.55em);
  text-indent: var(--reader-indent, 2em);
  text-align: justify;
  overflow-wrap: break-word;
}

.tail {
  margin: 2.5em 0 0;
  text-align: center;
}

.end {
  color: var(--faint, #b3ab9c);
  font-size: 0.9em;
}

.seek { flex: 0 0 100%; position: relative; }
.seek input { display: block; margin: 0; width: 100%; height: 24px; accent-color: var(--accent); }
.preview {
  position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%);
  width: min(100%, 420px); padding: 12px; box-sizing: border-box; z-index: 35;
  background: var(--bar); color: var(--fg); border: 1px solid var(--border);
  border-radius: 10px; box-shadow: 0 4px 20px #0002; overflow-wrap: anywhere;
}
.preview p { margin: 6px 0; line-height: 1.6; }
.preview strong { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.auto-scroll {
  display: flex;
  align-items: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.auto-scroll input { width: 88px; accent-color: var(--accent); }
.auto-scroll span { width: 52px; }
.status {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  justify-content: center;
  align-items: center;
  padding: 6px 16px;
  border-top: 1px solid var(--border, #e3ddd0);
  background: var(--bar, #fbf9f4);
  color: var(--muted, #9a9384);
  font-size: 12px;
}

.app.immersive .status {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  transform: translateY(105%);
  transition: transform 0.16s ease;
}

.app.immersive.reveal-bottom .status,
.app.immersive .status:not(.hidden) {
  transform: none;
}

.keys {
  color: var(--faint, #b8b1a3);
}

.notice {
  color: var(--accent, #b06a2c);
}

/* 操作反馈：固定浮层，盖在目录 / 排版面板（z-index 40）与书签卡片之上 */
.toast-float {
  position: fixed;
  left: 50%;
  bottom: 64px;
  z-index: 60;
  transform: translateX(-50%);
  width: max-content;
  max-width: min(560px, 80vw);
  pointer-events: none;
  padding: 8px 16px;
  border: 1px solid var(--border, #e3ddd0);
  border-radius: 999px;
  background: var(--bar, #fbf9f4);
  color: var(--fg, #2c2a26);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
  font-size: 13px;
  text-align: center;
}

.center {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  text-align: center;
}

.title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.muted {
  margin: 0;
  color: var(--muted, #9a9384);
}

.fine {
  margin: 8px 0 0;
  max-width: 30em;
  color: var(--muted, #a8a192);
  font-size: 13px;
  line-height: 1.7;
}

.error {
  margin: 0;
  color: var(--accent, #a4442c);
}

.primary {
  padding: 8px 20px;
}

.veil {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--veil, rgba(44, 42, 38, 0.35));
  color: #fff;
  font-size: 20px;
  pointer-events: none;
}

.veil span {
  padding: 24px 40px;
  border: 2px dashed rgba(255, 255, 255, 0.8);
  border-radius: 12px;
}

.welcome { display: flex; justify-content: center; background: var(--panel); }
.history { color: var(--accent); border: 0; background: transparent; cursor: pointer; padding: 3px 9px; }
.history:disabled { opacity: .4; }
.return { position: fixed; z-index: 9; background: var(--bar); border-radius: 8px; bottom: 108px; right: 8px; display: flex; gap: 3px; box-shadow: 0 3px 14px #0002; }
.bar button { white-space: nowrap; }
@media (max-width: 840px) {
  .bar { gap: 4px; padding: 6px; flex-wrap: wrap; }
  .bar button { padding: 6px 7px; font-size: 13px; }
  .where { order: -1; flex: 1 0 100%; flex-direction: row; justify-content: center; gap: 8px; }
  .bar { justify-content: center; }
  .body { position: relative; }
}
@media (max-width: 720px) {
  .bar { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); }
  .where { grid-column: 1 / 8; min-width: 0; }
  .bar .open { grid-column: 8; grid-row: 1; }
  .bar button { padding: 9px 0; font-size: min(3.45vw, 13px); }
  .return button { padding: 10px 7px; font-size: 13px; }
  .bar .count { font-size: 10px; margin-left: 1px; }
  .keys {
    display: none;
  }
}
</style>

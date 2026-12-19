<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { findPassages, precedes, snippet, type Location } from '../core/search'
import type { Chapter } from '../core/chapterParser'

const props = defineProps<{
  chapters: Chapter[]
  lines: string[][]
  origin: Location
  initial: string
}>()
const emit = defineEmits<{ close: []; pick: [point: Location] }>()
const input = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const text = ref(props.initial)
const query = computed(() => text.value.trim())
const all = ref(false)
const limit = computed(() => all.value && query.value ? null : props.origin)
const hits = shallowRef<Location[]>([])
const busy = ref(false)
const oldest = ref(false)
const page = ref(0)
const pageSize = 24
const pages = computed(() => Math.ceil(hits.value.length / pageSize))
const rows = computed(() => {
  const start = page.value * pageSize
  const end = hits.value.length - start
  const slice = oldest.value
    ? hits.value.slice(Math.max(0, end - pageSize), end).reverse()
    : hits.value.slice(start, start + pageSize)
  return slice.map(point => ({
    point,
    title: props.chapters[point.chapterIndex].title,
    ...snippet(props.lines[point.chapterIndex][point.paragraphIndex], query.value),
  }))
})
watch([query, limit], ([term, boundary], _, cleanup) => {
  hits.value = []
  busy.value = true
  oldest.value = false
  page.value = 0
  let cancelled = false
  const timer = setTimeout(async () => {
    const result = await findPassages(props.lines, term, boundary, () => cancelled)
    if (!cancelled) {
      hits.value = result
      busy.value = false
    }
  }, term ? 140 : 0)
  cleanup(() => { cancelled = true; clearTimeout(timer) })
}, { immediate: true })

watch(oldest, () => { page.value = 0 })
watch([page, oldest, hits], () => { if (list.value) list.value.scrollTop = 0 })
onMounted(() => { input.value?.focus(); input.value?.select() })

function context(point: Location) {
  const chapter = props.lines[point.chapterIndex]
  const start = Math.max(0, point.paragraphIndex - 1)
  return chapter.slice(start, point.paragraphIndex + 2).filter((_, i) =>
    precedes({ ...point, paragraphIndex: start + i }, limit.value))
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')" @keydown.esc.stop.prevent="emit('close')" @keydown.stop>
    <section role="dialog" aria-modal="true" aria-label="搜索与回顾" class="search">
      <header><strong>搜索与回顾</strong><button aria-label="关闭搜索" @click="emit('close')">×</button></header>
      <div class="form">
        <input ref="input" v-model="text" type="search" maxlength="80" aria-label="搜索正文" placeholder="输入人名或关键词，留空回顾前文" />
        <label><input v-model="all" type="checkbox" :disabled="!query" /> 全书搜索（可能剧透）</label>
        <span v-if="limit">仅查当前位置之前，不含当前段</span>
      </div>
      <div class="summary" aria-live="polite">
        <span v-if="busy">查找中…</span>
        <span v-else-if="!query">前文回顾 · 最近 {{ hits.length }} 段</span>
        <span v-else>找到 {{ hits.length }} 个段落</span>
        <button v-if="hits.length > 1" @click="oldest = !oldest">{{ oldest ? '切回最近' : '从最早看' }}</button>
      </div>
      <div ref="list" class="results">
        <p v-if="!busy && !hits.length" class="empty">{{ query ? '在此范围内没有找到，试试更短的关键词。' : '前面还没有正文。' }}</p>
        <article v-for="row in rows" :key="row.point.chapterIndex + ':' + row.point.paragraphIndex">
          <button class="result" @click="emit('pick', row.point)">
            <small>{{ row.title }} · 第 {{ row.point.paragraphIndex + 1 }} 段 ↗</small>
            <span>{{ row.left }}<mark v-if="row.match">{{ row.match }}</mark>{{ row.right }}</span>
          </button>
          <details v-if="query"><summary>查看上下文</summary>
            <p v-for="(line, i) in context(row.point)" :key="i">{{ line }}</p>
          </details>
        </article>
      </div>
      <footer v-if="pages > 1">
        <button :disabled="!page" @click="page--">上一页</button>
        {{ page + 1 }} / {{ pages }}
        <button :disabled="page + 1 >= pages" @click="page++">下一页</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; z-index: 45; display: grid; place-items: center; background: var(--veil); }
.search { display: flex; flex-direction: column; width: min(620px, 94vw); height: min(78dvh, 680px); background: var(--bar); border-radius: 14px; overflow: hidden; box-shadow: 0 20px 80px #0003; font-size: 14px; }
header, .summary, footer, .form { display: flex; align-items: center; justify-content: space-between; padding: 10px 18px; gap: 8px; }
header { font-size: 16px; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; background: transparent; border: 0; padding: 5px 8px; border-radius: 6px; }
button:disabled { opacity: .45; }
button:hover, summary:hover { background: var(--hover); }
header button { font-size: 20px; }
.form { padding-top: 0; flex-wrap: wrap; font-size: 12px; }
.form span, small, summary { opacity: .8; }
input[type=search] { width: 100%; padding: 11px 12px; border: 1px solid var(--border); background: var(--bg); border-radius: 8px; font-size: 16px; outline-color: var(--accent); }
input[type=checkbox] { accent-color: var(--accent); vertical-align: middle; }
.summary, footer { background: var(--panel); font-size: 13px; }
.summary button, small { color: var(--accent); }
.results { overflow: auto; padding: 0 14px; flex: 1; }
article { border-bottom: 1px solid var(--border); padding: 8px 0; overflow-wrap: anywhere; line-height: 1.75; }
.result { width: 100%; text-align: left; line-height: 1.75; }
small { display: block; }
mark { background: var(--active); color: var(--accent); font-weight: bold; }
details { margin: 0 8px; }
summary { cursor: pointer; width: fit-content; font-size: 12px; }
.empty { text-align: center; padding: 30px 10px; }
</style>

<script setup lang="ts">
import { computed } from 'vue'
import type { Location } from '../core/search'
import type { Snapshot } from '../core/library'
import type { Chapter } from '../core/chapterParser'

const props = defineProps<{
  main: Location
  days: number
  chapters: Chapter[]
  lines: (index: number) => string[]
  snapshots: Snapshot[]
}>()
const emit = defineEmits<{ pick: [point: Location]; close: [] }>()
const recent = computed(() => {
  const { chapterIndex, paragraphIndex, offset } = props.main
  const parts: string[] = []
  let remaining = 1500
  for (let c = chapterIndex; c >= 0 && remaining > 0; c--) {
    const lines = props.lines(c)
    for (let p = c === chapterIndex ? paragraphIndex : lines.length - 1; p >= 0 && remaining > 0; p--) {
      const line = lines[p] ?? ''
      const text = c === chapterIndex && p === paragraphIndex ? line.slice(0, offset ?? 0) : line
      if (text) parts.push(text.slice(-remaining))
      remaining -= text.length
    }
  }
  return parts.reverse().join('\n')
})
const previous = computed(() => {
  const end = props.main.chapterIndex
  const start = Math.max(0, end - 5)
  return props.chapters.slice(start, end).map((chapter, i) => ({
    title: chapter.title, chapterIndex: start + i, paragraphIndex: 0,
  })).reverse()
})
</script>

<template>
  <div class="shade" @click.self="emit('close')">
    <section class="recap" role="dialog" aria-modal="true" aria-label="续读回顾">
      <header><strong>{{ days >= 7 ? '久别续读' : '续读回顾' }}</strong>
        <button @click="emit('close')">关闭</button></header>
      <div class="content">
        <small v-if="days">打开本书时，距上次保存进度已过 {{ days }} 天</small>
        <h3>{{ chapters[main.chapterIndex]?.title }} · 第 {{ main.paragraphIndex + 1 }} 段</h3>
        <button @click="emit('pick', { chapterIndex: main.chapterIndex, paragraphIndex: 0 })">回看本章开头</button>
        <h4>进度前的原文 · 最多 1500 字</h4>
        <small>包含可能跳过的内容。回看期间保留主进度。</small>
        <p>{{ recent || '这里是全书开头，暂无前文。' }}</p>
        <details v-if="previous.length"><summary>前 {{ previous.length }} 章</summary>
          <button v-for="p in previous" :key="p.chapterIndex" @click="emit('pick', p)">{{ p.title }}</button>
        </details>
        <details><summary>进度快照 · {{ snapshots.length }}</summary>
          <small>跨日和大跨度跳转前自动保留。先回看，再选「从这里继续读」恢复。</small>
          <button v-for="(p, i) in snapshots" :key="i" @click="emit('pick', p)">
            {{ new Date(p.updatedAt).toLocaleString() }} · 第 {{ p.chapterIndex + 1 }} 章第 {{ p.paragraphIndex + 1 }} 段
          </button>
        </details>
      </div>
      <button class="continue" @click="emit('close')">继续阅读</button>
    </section>
  </div>
</template>

<style scoped>
.shade { position: fixed; inset: 0; z-index: 45; background: var(--veil); display: grid; place-items: center; }
.recap { width: min(94vw, 620px); max-height: 86dvh; display: flex; flex-direction: column;
  background: var(--bar); border-radius: 16px; overflow: hidden; }
header { display: flex; align-items: center; justify-content: space-between; padding: 6px 14px 6px 22px; }
.content { overflow: auto; padding: 16px 22px; background: var(--bg); overflow-wrap: anywhere; }
p { white-space: pre-line; line-height: 1.95; }
small { color: var(--muted); }
h3, h4 { margin: 14px 0 6px; }
button, summary { cursor: pointer; color: var(--accent); font: inherit; padding: 11px 6px; border: none; background: transparent; }
button:hover, summary:hover { background: var(--hover); }
details { border-top: 1px solid var(--border); }
details button { display: block; text-align: left; }
.continue { font-weight: bold; padding: 14px; }
</style>

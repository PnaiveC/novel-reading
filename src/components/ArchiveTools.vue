<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { compareArchive, exportArchive, parseArchive, restoreArchive } from '../core/archive'
import { formatStamp } from '../core/time'
import type { Library, ReadingProgress } from '../core/library'
import type { ReadingSettings } from '../core/settings'

const props = defineProps<{ library: Library; settings: ReadingSettings; currentId?: string; count: number }>()
const emit = defineEmits<{ refresh: []; settings: [value: ReadingSettings]; busy: [value: boolean] }>()
const input = ref<HTMLInputElement>()
const busy = ref(false)
const message = ref('')
const storage = ref('')
onMounted(async () => {
  const kind = await props.library.storageKind()
  storage.value = kind === 'memory' ? '仅临时保存，关闭后丢失' : '本机 · ' + kind
})

async function run(action: () => Promise<string>) {
  busy.value = true
  emit('busy', true)
  message.value = '正在处理…'
  try {
    message.value = await action()
  } catch (error) {
    message.value = error instanceof Error ? error.message : '操作失败'
  } finally {
    busy.value = false
    emit('busy', false)
  }
}

function backup(id?: string) {
  return run(async () => {
    const data = await exportArchive(props.library, props.settings, id)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    a.download = (id ? '单书' : '书库') + '-' + Date.now() + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    return '已请求下载，请检查下载目录。备份含明文正文，请妥善保管。'
  })
}

type Archive = ReturnType<typeof parseArchive>
const pending = shallowRef<{ archive: Archive; report: Awaited<ReturnType<typeof compareArchive>> }>()

function locationLabel(point: ReadingProgress | null) {
  if (!point) return '无进度'
  const char = point.offset ? ` · 第 ${point.offset + 1} 字` : ''
  return `第 ${point.chapterIndex + 1} 章第 ${point.paragraphIndex + 1} 段${char} · ${formatStamp(point.updatedAt)}`
}

async function restore() {
  const file = input.value?.files?.[0]
  if (!file || !input.value) return
  input.value.value = ''
  await run(async () => {
    let archive
    try { archive = parseArchive(await file.text()) }
    catch { return '无法读取备份，请选择本阅读器导出的完整 JSON 文件。' }
    pending.value = { archive, report: await compareArchive(props.library, archive.items) }
    return '确认后只新增缺少的书，已有进度和书签保持不变。'
  })
}

function applyRestore() {
  if (!pending.value || busy.value) return
  const { archive } = pending.value
  pending.value = undefined
  return run(async () => {
    try {
      const result = await restoreArchive(props.library, archive.items)
      if (confirm('同时使用备份中的排版和主题吗？取消可保留当前设置。')) emit('settings', archive.settings)
      return `已新增 ${result.added} 本，跳过已有记录 ${result.skipped} 本。`
    } finally {
      emit('refresh')
    }
  })
}
</script>

<template>
  <footer>
    <div v-if="pending" class="comparison">
      <strong>预计新增 {{ pending.report.added }} 本 · 本机已有 {{ pending.report.conflicts.length }} 本</strong>
      <div class="conflicts">
        <div v-for="row in pending.report.conflicts" :key="row.id">
          <b>{{ row.name }}{{ row.name === row.backupName ? '' : '（备份名 ' + row.backupName + '）' }}</b>
          <div>本机 · {{ locationLabel(row.local) }}</div>
          <div>备份 · {{ locationLabel(row.backup) }}</div>
          <div>书签位置 · 共有 {{ row.shared }} · 仅本机 {{ row.localOnly }} · 仅备份 {{ row.backupOnly }}</div>
        </div>
      </div>
      <button @click="pending = undefined; message = '已取消，没有写入。'">取消恢复</button>
      <button @click="applyRestore">确认恢复</button>
    </div>
    <div v-else class="tools">
      <button v-if="count" :disabled="busy" @click="backup()">备份书库</button>
      <button v-if="currentId" :disabled="busy" @click="backup(currentId)">备份在读</button>
      <button :disabled="busy" @click="input?.click()">恢复备份</button>
      <input ref="input" hidden type="file" accept=".json,application/json" @change="restore" />
      <span>{{ storage }}</span>
    </div>
    <p role="status">{{ message || '备份含正文、进度、书签和排版。恢复时保留本机已有记录。' }}</p>
  </footer>
</template>

<style scoped>
.conflicts { max-height: 24dvh; overflow: auto; overflow-wrap: anywhere; line-height: 1.6; }
.conflicts > div { padding: 6px 0; border-bottom: 1px solid var(--border); }
.comparison button { margin: 6px 8px 0 0; }
footer { padding: 12px 16px; border-top: 1px solid var(--border); font-size: 12px; }
.tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
span { margin-left: auto; }
button { padding: 6px 9px; background: var(--panel); color: inherit; border: 1px solid var(--border); border-radius: 6px; cursor: pointer; }
button:hover { background: var(--hover); }
p { margin: 9px 0 0; line-height: 1.6; opacity: .8; }
</style>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { exportArchive, parseArchive, restoreArchive } from '../core/archive'
import type { Library } from '../core/library'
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

async function restore() {
  const file = input.value?.files?.[0]
  if (!file || !input.value) return
  input.value.value = ''
  await run(async () => {
    let archive
    try { archive = parseArchive(await file.text()) }
    catch { return '无法读取备份，请选择本阅读器导出的完整 JSON 文件。' }
    if (!confirm(`备份含 ${archive.items.length} 本书。仅新增，已有书籍及进度将保留。继续吗？`)) return ''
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
    <div class="tools">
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
footer { padding: 12px 16px; border-top: 1px solid var(--border); font-size: 12px; }
.tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
span { margin-left: auto; }
button { padding: 6px 9px; background: var(--panel); color: inherit; border: 1px solid var(--border); border-radius: 6px; cursor: pointer; }
button:hover { background: var(--hover); }
p { margin: 9px 0 0; line-height: 1.6; opacity: .8; }
</style>

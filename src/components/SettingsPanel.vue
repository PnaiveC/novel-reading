<script setup lang="ts">
import { computed, ref } from 'vue'
import { ENCODING_OPTIONS, type Encoding } from '../core/encoding'
import { FONT_OPTIONS, type ReadingSettings } from '../core/settings'
import { THEME_OPTIONS } from '../core/theme'

const props = defineProps<{
  settings: ReadingSettings
  individual: boolean
  presets: Map<string, ReadingSettings>
  resolvedTheme: 'light' | 'dark' | 'sepia'
  encoding: Encoding
  encodingLabel: string
  canSwitchEncoding: boolean
  immersive: boolean
}>()

const emit = defineEmits<{
  update: [patch: Partial<ReadingSettings>]
  encoding: [value: Encoding]
  immersive: []
  shortcuts: []
  reset: []
  scope: [on: boolean]
  save: [name: string]
  remove: [name: string]
  apply: [value: ReadingSettings]
  close: []
}>()

const name = ref('')
const palette = computed(() => props.settings.colors ?? {
  light: { background: '#f6f3ec', text: '#2c2a26' },
  dark: { background: '#16181b', text: '#c9c7c3' },
  sepia: { background: '#f3ead7', text: '#3b3225' },
}[props.resolvedTheme])

function save() {
  emit('save', name.value.trim())
  name.value = ''
}

function number(event: Event): number {
  return Number((event.target as HTMLInputElement).value)
}

function text(event: Event): string {
  return (event.target as HTMLSelectElement).value
}
</script>

<template>
  <section class="panel">
    <div class="row scope">
      <label><input type="checkbox" :checked="individual" @change="emit('scope', !individual)" />仅此书</label>
      <span>{{ individual ? '取消勾选将清除本书设置，恢复继承' : '继承全局默认，修改会影响所有继承的书' }}</span>
    </div>
    <div class="row">
      <label class="field">
        <span>字号 {{ props.settings.fontSize }}px</span>
        <input
          type="range"
          min="14"
          max="30"
          step="1"
          :value="props.settings.fontSize"
          @input="emit('update', { fontSize: number($event) })"
        />
      </label>

      <label class="field">
        <span>行距 {{ props.settings.lineHeight.toFixed(2) }}</span>
        <input
          type="range"
          min="1.3"
          max="2.6"
          step="0.05"
          :value="props.settings.lineHeight"
          @input="emit('update', { lineHeight: number($event) })"
        />
      </label>

      <label class="field">
        <span>页宽 {{ props.settings.maxWidth }}em</span>
        <input
          type="range"
          min="24"
          max="60"
          step="1"
          :value="props.settings.maxWidth"
          @input="emit('update', { maxWidth: number($event) })"
        />
      </label>

      <label class="field">
        <span>段间距 {{ props.settings.paragraphSpacing.toFixed(2) }}em</span>
        <input
          type="range"
          min="0"
          max="2"
          step="0.05"
          :value="props.settings.paragraphSpacing"
          @input="emit('update', { paragraphSpacing: number($event) })"
        />
      </label>
    </div>

    <div class="row">
      <label class="field short">
        <span>字体</span>
        <select :value="props.settings.fontFamily" @change="emit('update', { fontFamily: text($event) as ReadingSettings['fontFamily'] })">
          <option v-for="font in FONT_OPTIONS" :key="font.value" :value="font.value">{{ font.label }}</option>
        </select>
      </label>

      <label class="field short">
        <span>首行缩进</span>
        <select
          :value="String(props.settings.indent)"
          @change="emit('update', { indent: Number(text($event)) === 0 ? 0 : 2 })"
        >
          <option value="2">两个字符</option>
          <option value="0">不缩进</option>
        </select>
      </label>

      <label class="field">
        <span>编码（当前 {{ props.encodingLabel }}）</span>
        <select
          :value="props.encoding"
          :disabled="!props.canSwitchEncoding"
          @change="emit('encoding', text($event) as Encoding)"
        >
          <option v-for="item in ENCODING_OPTIONS" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select>
        <small class="hint">
          {{
            props.canSwitchEncoding
              ? '正文乱码就换一个，阅读位置不变'
              : '本机只缓存了正文，切换编码请重新拖入原文件'
          }}
        </small>
      </label>

      <label class="field short">
        <span>主题（T 循环）</span>
        <select
          :value="props.settings.theme"
          @change="emit('update', { theme: text($event) as ReadingSettings['theme'], colors: undefined })"
        >
          <option v-for="item in THEME_OPTIONS" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select>
        <small class="hint">「跟随系统」跟着电脑的浅色 / 深色走</small>
      </label>

    </div>
    <div class="row colors">
      <label>背景 <input type="color" :value="palette.background"
        @input="emit('update', { colors: { ...palette, background: text($event) } })" /></label>
      <label>文字 <input type="color" :value="palette.text"
        @input="emit('update', { colors: { ...palette, text: text($event) } })" /></label>
      <button v-if="settings.colors" @click="emit('update', { colors: undefined })">使用主题配色</button>
    </div>
    <div class="row presets">
      <input v-model="name" aria-label="预设名称" placeholder="预设名称" maxlength="24"
        @keydown.enter.prevent="!$event.isComposing && save()" />
      <button :disabled="!name.trim()" @click="save">
        {{ presets.has(name.trim()) ? '覆盖同名预设' : '保存预设' }}
      </button>
      <span v-for="[key, value] in presets" :key="key">
        <button @click="emit('apply', value)">{{ key }}</button>
        <button :aria-label="'删除预设 ' + key" @click="emit('remove', key)">×</button>
      </span>
    </div>
    <div class="row">
      <div class="actions">
        <button :class="{ on: props.immersive }" title="沉浸模式（M）：平时只剩正文" @click="emit('immersive')">
          沉浸模式{{ props.immersive ? '（开）' : '' }}
        </button>
        <button title="改键位（C3）" @click="emit('shortcuts')">快捷键</button>
        <button @click="emit('reset')">恢复默认</button>
        <button @click="emit('close')">收起</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.panel {
  flex: none;
  max-height: 55dvh;
  overflow: auto;
  padding: 10px 16px 12px;
  border-bottom: 1px solid var(--border, #e3ddd0);
  background: var(--bar, #fbf9f4);
  color: var(--fg, #6d675c);
  font-size: 12px;
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px 20px;
}

.scope, .colors, .presets { align-items: center; gap: 6px 12px; }
.scope label, .colors label { display: inline-flex; align-items: center; gap: 4px; }
.colors input { width: 42px; height: 28px; padding: 1px; cursor: pointer; }
.presets input {
  width: 10em; padding: 6px 8px; border-radius: 5px;
  background: var(--bg); color: inherit; border: 1px solid var(--border);
}
.presets span { display: flex; max-width: 100%; overflow-wrap: anywhere; }

.row + .row {
  margin-top: 8px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 150px;
}

.field.short {
  min-width: 120px;
}

.field input[type='range'] {
  width: 150px;
}

select {
  font: inherit;
  padding: 2px 4px;
  border: 1px solid var(--border, #ddd6c8);
  border-radius: 4px;
  background: var(--bg, #fff);
  color: inherit;
}

select:disabled {
  opacity: 0.55;
}

.hint {
  color: var(--muted, #a8a192);
}

.actions {
  flex-wrap: wrap;
  display: flex;
  gap: 8px;
  margin-left: auto;
}

button {
  font: inherit;
  padding: 3px 10px;
  border: 1px solid var(--border, #ddd6c8);
  border-radius: 6px;
  background: var(--bg, #fff);
  color: var(--fg, #4a463d);
  cursor: pointer;
}

button.on {
  border-color: var(--accent, #c8bfae);
  background: var(--active, #e2dccc);
}
</style>

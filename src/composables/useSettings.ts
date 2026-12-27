import { computed, ref } from 'vue'
import { DEFAULT_SETTINGS, normalizeSettings, type ReadingSettings } from '../core/settings'
import { loadLayouts, loadSettings, saveLayouts, saveSettings } from '../core/storage'

export function useSettings(bookId: () => string | undefined = () => undefined) {
  const globalSettings = ref(loadSettings() ?? DEFAULT_SETTINGS)
  const books = ref(loadLayouts('books'))
  const presets = ref(loadLayouts('presets'))
  const individual = computed(() => books.value.has(bookId() ?? ''))
  const settings = computed(() => books.value.get(bookId() ?? '') ?? globalSettings.value)

  function setIndividual(on: boolean) {
    const id = bookId()
    if (!id) return
    if (on) books.value.set(id, normalizeSettings(settings.value))
    else books.value.delete(id)
    saveLayouts('books', books.value)
  }

  function replace(value: ReadingSettings) {
    const id = bookId()
    if (id && individual.value) {
      books.value.set(id, normalizeSettings(value))
      saveLayouts('books', books.value)
    } else {
      globalSettings.value = normalizeSettings(value)
      saveSettings(globalSettings.value)
    }
  }

  function update(patch: Partial<ReadingSettings>) {
    replace({ ...settings.value, ...patch })
  }

  function savePreset(name: string) {
    name = name.trim()
    if (!name) return
    presets.value.set(name, normalizeSettings(settings.value))
    saveLayouts('presets', presets.value)
  }

  function removePreset(name: string) {
    presets.value.delete(name)
    saveLayouts('presets', presets.value)
  }

  return { settings, individual, setIndividual, update, replace, presets, savePreset, removePreset,
    reset: () => replace(DEFAULT_SETTINGS) }
}

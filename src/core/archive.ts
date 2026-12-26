import { MAX_SNAPSHOTS, validSnapshot } from './library'
import { base64ToBytes, bytesToBase64 } from './base64'
import { computeBookId } from './book'
import { bookmarkId, type Bookmark } from './bookmarks'
import { decodeText, ENCODING_LABELS } from './encoding'
import type { Library, ReadingProgress, StoredBook } from './library'
import { normalizeSettings, type ReadingSettings } from './settings'

interface Item {
  book: StoredBook
  progress: ReadingProgress | null
  bookmarks: Bookmark[]
}

export async function exportArchive(library: Library, settings: ReadingSettings, id?: string) {
  const rows = (await library.listBooks()).filter(row => !id || row.id === id)
  if (!rows.length) throw new Error('没有可备份的书')
  const items = []
  for (const row of rows) {
    const record = await library.getBook(row.id)
    if (!record) throw new Error('书库已变化，请刷新后重试')
    const { bytes, text, ...meta } = record
    items.push({
      book: bytes?.length ? { ...meta, raw: bytesToBase64(bytes) } : { ...meta, text },
      progress: row.progress ?? null,
      bookmarks: await library.loadBookmarks(row.id),
    })
  }
  return JSON.stringify({ format: 'novel-reading', version: 1, settings, items })
}

function valid(ok: unknown): asserts ok {
  if (!ok) throw new Error('备份格式不支持或内容损坏')
}
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0
const anchor = (a: Bookmark | ReadingProgress) => a && natural(a.chapterIndex) && natural(a.paragraphIndex)

function readItem(item: Item): Item {
  const { book, progress, bookmarks } = item
  const { id, name, size, encoding, addedAt, lastOpenedAt, encodingLocked, raw } =
    book as StoredBook & { raw?: string }
  valid(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && typeof name === 'string')
  valid(natural(size) && natural(addedAt) && natural(lastOpenedAt))
  valid(typeof encoding === 'string' && Object.hasOwn(ENCODING_LABELS, encoding))
  valid(encodingLocked === undefined || typeof encodingLocked === 'boolean')
  let bytes: Uint8Array | undefined
  let text = book.text
  if (raw !== undefined) {
    valid(typeof raw === 'string' && raw.length > 0 && raw.length === Math.ceil(size / 3) * 4)
    bytes = base64ToBytes(raw)
    valid(bytes.length === size && computeBookId(bytes) === id && bytesToBase64(bytes) === raw)
    text = decodeText(bytes, encoding).replace(/^\uFEFF/, '')
  }
  valid(typeof text === 'string')
  valid(progress === null || (validSnapshot(progress)
    && (progress.snapshots === undefined || (Array.isArray(progress.snapshots)
      && progress.snapshots.length <= MAX_SNAPSHOTS && progress.snapshots.every(validSnapshot)))
    && (progress.percent === undefined || (natural(progress.percent) && progress.percent <= 100))
    && (progress.chapterCount === undefined || natural(progress.chapterCount))))
  valid(Array.isArray(bookmarks) && bookmarks.every(b => anchor(b) && natural(b.createdAt)
    && b.id === bookmarkId(b.chapterIndex, b.paragraphIndex)
    && typeof b.chapterTitle === 'string' && typeof b.excerpt === 'string'))
  valid(new Set(bookmarks.map(b => b.id)).size === bookmarks.length)
  return { book: { id, name, size, encoding, addedAt, lastOpenedAt, encodingLocked, bytes, text }, progress, bookmarks }
}

/** 先检查整份文件，再逐本新增。空间不足时已完成的书可在重试时跳过。 */
export function parseArchive(source: string) {
  const data = JSON.parse(source)
  valid(data?.format === 'novel-reading' && data.version === 1 && Array.isArray(data.items) && data.items.length)
  const items: Item[] = data.items.map(readItem)
  valid(new Set(items.map(item => item.book.id)).size === items.length)
  return { items, settings: normalizeSettings(data.settings) }
}

export async function restoreArchive(library: Library, items: Item[]) {
  let added = 0
  let skipped = 0
  for (const { book, progress, bookmarks } of items) {
    try {
      if (await library.insertBook(book, progress, bookmarks)) added++
      else skipped++
    } catch {
      throw new Error(`已新增 ${added} 本，跳过 ${skipped} 本。写入失败，请检查存储空间后重试。`)
    }
  }
  return { added, skipped }
}

/** 只比较文件 ID，不按书名推断同一本书。预览不读取正文，也不写入书库。 */
export async function compareArchive(library: Library, items: Item[]) {
  const local = new Map((await library.listBooks()).map(row => [row.id, row]))
  const conflicts = []
  for (const item of items) {
    const row = local.get(item.book.id)
    if (!row) continue
    const marks = await library.loadBookmarks(row.id)
    const localIds = new Set(marks.map(mark => mark.id))
    const shared = item.bookmarks.filter(mark => localIds.has(mark.id)).length
    conflicts.push({
      id: row.id, name: row.name, backupName: item.book.name,
      local: row.progress ?? null, backup: item.progress,
      localOnly: marks.length - shared, backupOnly: item.bookmarks.length - shared, shared,
    })
  }
  return { added: items.length - conflicts.length, conflicts }
}

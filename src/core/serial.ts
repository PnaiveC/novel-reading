import type { LoadedBook } from './book'
import { parseChapters } from './chapterParser'
import type { Library, ReadingProgress, StoredBook } from './library'
import { splitParagraphs } from './paragraphs'
import { computeBookSpan, percentAt } from './position'

export interface UpdateOffer {
  from: string
  to: string
  before: number
  after: number
  marks: number
}

function normalized(text: string) {
  return text.replace(/\r\n/g, '\n').trimEnd()
}

/** 只有旧章节和段落仍在原位才可继承，避免解析规则因文件变长而从全文切到分节。 */
function compatible(old: StoredBook, next: LoadedBook) {
  const prefix = normalized(old.text)
  const full = normalized(next.text)
  if (!prefix.trim() || !full.startsWith(prefix + '\n')) return 0
  const chapters = parseChapters(old.text)
  for (const [i, chapter] of chapters.entries()) {
    const target = next.chapters[i]
    if (!target || chapter.title !== target.title) return 0
    const paragraphs = splitParagraphs(target.content)
    if (!splitParagraphs(chapter.content).every((text, j) => paragraphs[j] === text)) return 0
  }
  return chapters.length
}

function recalculate(next: LoadedBook, progress: ReadingProgress | null) {
  if (!progress) return null
  const { chapterIndex, paragraphIndex } = progress
  const count = splitParagraphs(next.chapters[chapterIndex]?.content ?? '').length
  const ratio = count > 1 ? paragraphIndex / (count - 1) : count
  return { ...progress, chapterCount: next.chapters.length,
    percent: percentAt(computeBookSpan(next.chapters), chapterIndex, ratio) }
}

export async function inheritSerial(library: Library, next: LoadedBook, currentId: string | undefined,
  confirm: (offer: UpdateOffer) => boolean, now: number) {
  const rows = (await library.listBooks())
    .filter(row => row.id !== next.id && (row.id === currentId || row.name === next.name))
    .sort((a, b) => b.size - a.size)
  for (const row of rows) {
    const old = await library.getBook(row.id)
    if (!old) continue
    const before = compatible(old, next)
    if (!before) continue
    const bookmarks = await library.loadBookmarks(row.id)
    if (!confirm({ from: old.name, to: next.name, before, after: next.chapters.length, marks: bookmarks.length })) return false
    const { id, name, size, encoding, bytes, text } = next
    const record = { id, name, size, encoding, bytes, text, addedAt: now, lastOpenedAt: now }
    return library.insertBook(record, recalculate(next, row.progress ?? null), bookmarks)
  }
  return false
}

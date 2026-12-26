import { ref, watch } from 'vue'
import type { Library } from '../core/library'
import type { Reader } from './useReader'
import { makeBookmark, removeBookmark, upsertBookmark, type Bookmark } from '../core/bookmarks'

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error)
}

export function useBookmarks(library: Library, reader: Reader, flash: (message: string) => void) {
  const { book, chapterIndex, anchorIndex, paragraphsOf, chapter } = reader
  const bookmarks = ref<Bookmark[]>([])

  watch(
    () => reader.removed.value ? undefined : book.value?.id,
    async (id) => {
      bookmarks.value = []
      if (!id) return
      try {
        const items = await library.loadBookmarks(id)
        if (book.value?.id === id) bookmarks.value = items
      } catch {
        flash('读取书签失败，请重新打开本书')
      }
    },
  )

  async function addBookmark(): Promise<void> {
    if (reader.removed.value) {
      flash('本书已移除，请重新打开 TXT 后再管理书签')
      return
    }
    const current = book.value
    if (!current) {
      flash('还没有打开的书，书签没加成')
      return
    }
    const text = paragraphsOf(chapterIndex.value)[anchorIndex.value] ?? ''
    const bookmark = makeBookmark({
      chapterIndex: chapterIndex.value,
      paragraphIndex: anchorIndex.value,
      chapterTitle: chapter.value?.title ?? '',
      text,
      createdAt: Date.now(),
    })
    const before = bookmarks.value
    const exists = before.some((item) => item.id === bookmark.id)
    const next = upsertBookmark(before, bookmark)
    try {
      await library.saveBookmarks(current.id, next)
    } catch (error) {
      flash(`书签没存下（${messageOf(error)}），换个位置再试试`)
      return
    }
    if (book.value?.id !== current.id) return
    bookmarks.value = next
    flash(exists ? '这条书签已经有了 · 已更新时间' : `已加书签 · ${chapter.value?.title ?? ''}`)
  }

  async function dropBookmark(id: string): Promise<void> {
    if (reader.removed.value) {
      flash('本书已移除，请重新打开 TXT 后再管理书签')
      return
    }
    const current = book.value
    if (!current) {
      flash('还没有打开的书，书签没删掉')
      return
    }
    const next = removeBookmark(bookmarks.value, id)
    try {
      await library.saveBookmarks(current.id, next)
    } catch (error) {
      flash(`书签没删掉（${messageOf(error)}）`)
      return
    }
    if (book.value?.id !== current.id) return
    bookmarks.value = next
    flash('已删掉这条书签')
  }

  return { bookmarks, addBookmark, dropBookmark }
}

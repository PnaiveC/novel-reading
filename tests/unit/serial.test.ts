import { expect, it, vi } from 'vitest'
import { createLibrary } from '../../src/core/library'
import { useReader } from '../../src/composables/useReader'
import { makeBookmark } from '../../src/core/bookmarks'
import { fileOf } from '../helpers/fakes'

const source = '第一章 相遇\n甲\n乙\n第二章 分别\n丙'
const file = (text: string, name = '连载.txt') => fileOf(name, new TextEncoder().encode(text))

async function setup(accept = true) {
  const library = createLibrary({ indexedDb: null, storage: null })
  const confirmUpdate = vi.fn(() => accept)
  const reader = useReader({ library, confirmUpdate })
  await reader.openFile(file(source))
  const id = reader.book.value!.id
  reader.jumpTo(1, 0)
  const marks = [makeBookmark({ chapterIndex: 0, paragraphIndex: 1, createdAt: 1 })]
  await library.saveBookmarks(id, marks)
  return { library, reader, id, marks, confirmUpdate }
}

it('改名追加、换行变化：复制书签、重算进度、保留两版，重开不再提示', async () => {
  const { library, reader, id, marks, confirmUpdate } = await setup()
  const update = file(source.replaceAll('\n', '\r\n') + '\r\n第三章 重逢\r\n丁', '新版.txt')
  await reader.openFile(update)
  const nextId = reader.book.value!.id
  expect(nextId).not.toBe(id)
  expect(reader.chapterIndex.value).toBe(1)
  expect(await library.loadBookmarks(nextId)).toEqual(marks)
  expect(await library.loadBookmarks(id)).toEqual(marks)
  expect((await library.loadProgress(nextId))?.percent).toBeLessThan(100)
  expect((await library.listBooks()).length).toBe(2)
  await reader.openFile(update)
  expect(confirmUpdate).toHaveBeenCalledTimes(1)
})

it('同名改写不继承，拒绝后作为新书阅读', async () => {
  const { reader, confirmUpdate, library } = await setup(false)
  await reader.openFile(file(source.replace('甲', '改') + '\n第三章\n丁'))
  expect(confirmUpdate).not.toHaveBeenCalled()
  await reader.openFile(file(source + '\n第三章\n丁'))
  expect(confirmUpdate).toHaveBeenCalledTimes(1)
  expect(reader.chapterIndex.value).toBe(0)
  expect(await library.loadBookmarks(reader.book.value!.id)).toEqual([])
})

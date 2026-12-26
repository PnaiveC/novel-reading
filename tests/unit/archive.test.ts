import { expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { createLibrary } from '../../src/core/library'
import { loadBookFromBytes } from '../../src/core/book'
import { makeBookmark } from '../../src/core/bookmarks'
import { DEFAULT_SETTINGS } from '../../src/core/settings'
import { compareArchive, exportArchive, parseArchive, restoreArchive } from '../../src/core/archive'
import { memoryStorage } from '../helpers/fakes'

const source = createLibrary({ indexedDb: null, storage: null })
const loaded = loadBookFromBytes('甲.txt', new TextEncoder().encode('第一章 起\n甲\n乙'))
const book = { ...loaded, addedAt: 1, lastOpenedAt: 2 }
const progress = { chapterIndex: 0, paragraphIndex: 1, updatedAt: 3 }
const marks = [makeBookmark({ ...progress, createdAt: 4 })]
const archive = async () => {
  await source.insertBook(book, progress, marks)
  return exportArchive(source, DEFAULT_SETTINGS, book.id)
}

it.each([
  createLibrary({ indexedDb: new IDBFactory() }),
  createLibrary({ indexedDb: null, storage: memoryStorage() }),
  createLibrary({ indexedDb: null, storage: null }),
])('备份往返，重复恢复不覆盖后来进度', async library => {
  const data = parseArchive(await archive())
  expect(data.settings).toEqual(DEFAULT_SETTINGS)
  expect(await restoreArchive(library, data.items)).toEqual({ added: 1, skipped: 0 })
  expect((await library.getBook(book.id))?.text).toBe(book.text)
  expect(await library.loadBookmarks(book.id)).toEqual(marks)
  expect(await library.loadProgress(book.id)).toEqual(progress)
  await library.saveProgress(book.id, { ...progress, updatedAt: 10 })
  expect(await restoreArchive(library, data.items)).toEqual({ added: 0, skipped: 1 })
  expect((await library.loadProgress(book.id))?.updatedAt).toBe(10)
})

it('拒绝损坏的原始文件、负锚点、重复项和未知版本', async () => {
  const raw = await archive()
  const data = JSON.parse(raw)
  expect(() => parseArchive(raw.replace('"version":1', '"version":2'))).toThrow()
  expect(() => parseArchive(raw.replace('"paragraphIndex":1', '"paragraphIndex":-1'))).toThrow()
  expect(() => parseArchive(raw.replace(data.items[0].book.raw, 'AAAA'))).toThrow()
  data.items.push(data.items[0])
  expect(() => parseArchive(JSON.stringify(data))).toThrow()
})

it('小存储写入中途失败，撤回本书和索引', async () => {
  const storage = memoryStorage()
  const write = storage.setItem.bind(storage)
  storage.setItem = (key, value) => {
    if (key.includes('bookmarks:')) throw new Error('quota')
    write(key, value)
  }
  const library = createLibrary({ indexedDb: null, storage })
  await expect(restoreArchive(library, parseArchive(await archive()).items)).rejects.toThrow('写入失败')
  expect(await library.listBooks()).toEqual([])
  expect(await library.getBook(book.id)).toBeNull()
})

it('旧版仅正文记录可恢复，有本机进度时不写入冲突书目', async () => {
  const old = createLibrary({ indexedDb: null, storage: null })
  await old.saveBook({ ...book, bytes: undefined, id: 'old' })
  const { items } = parseArchive(await exportArchive(old, DEFAULT_SETTINGS))
  const library = createLibrary({ indexedDb: new IDBFactory() })
  await library.saveProgress('old', progress)
  expect(await restoreArchive(library, items)).toEqual({ added: 0, skipped: 1 })
  expect(await library.getBook('old')).toBeNull()
  expect(await library.loadProgress('old')).toEqual(progress)
  const clean = createLibrary({ indexedDb: null, storage: null })
  expect(await restoreArchive(clean, items)).toEqual({ added: 1, skipped: 0 })
  expect((await clean.getBook('old'))?.text).toBe(book.text)
})

it('旧备份可读，非法段内位置和过量快照不能导入', async () => {
  const data = JSON.parse(await archive())
  data.items[0].progress = { ...progress, offset: -1 }
  expect(() => parseArchive(JSON.stringify(data))).toThrow()
  data.items[0].progress = { ...progress, snapshots: Array(31).fill(progress) }
  expect(() => parseArchive(JSON.stringify(data))).toThrow()
})

it('恢复预览按文件区分同名书，比较段落和书签位置，不写库', async () => {
  const library = createLibrary({ indexedDb: null, storage: null })
  const { items } = parseArchive(await archive())
  const local = { ...progress, paragraphIndex: 0, updatedAt: 10 }
  const localMarks = [makeBookmark({ ...local, createdAt: 10 })]
  await library.insertBook(book, local, localMarks)
  const other = { ...items[0], book: { ...book, id: 'different' } }
  const report = await compareArchive(library, [...items, other])
  expect(report.added).toBe(1)
  expect(report.conflicts).toMatchObject([{ local, backup: progress, localOnly: 1, backupOnly: 1, shared: 0 }])
  expect(await library.loadProgress(book.id)).toEqual(local)
  expect(await library.loadBookmarks(book.id)).toEqual(localMarks)
  expect(await library.listBooks()).toHaveLength(1)
})

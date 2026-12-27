import { beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import App from '../../src/App.vue'
import { computeBookId } from '../../src/core/book'
import { createLibrary, type Library, type StoredBook } from '../../src/core/library'
import { clearStorage, loadSettings, loadShortcuts, loadUiPrefs } from '../../src/core/storage'
import { memoryStorage } from '../helpers/fakes'

const encoder = new TextEncoder()

const TOC_NOVEL = [
  '第一章 初见',
  '正文一。',
  '',
  '第二章 重逢',
  '正文二。',
  '',
  '第三章 远行',
  '正文三。',
  '',
  '第四章 归途',
  '正文四。',
  '',
  '第五章 结尾',
  '正文五。',
].join('\n')

/** 每个测试一套自己的本机存储；断言用同一个后端的另一个书库实例 */
let store: Storage = memoryStorage()

function readerLibrary(): Library {
  return createLibrary({ indexedDb: null, storage: store })
}

async function mountApp(text = TOC_NOVEL): Promise<VueWrapper> {
  const bytes = encoder.encode(text)
  const stored: StoredBook = {
    id: 'hash-ui',
    name: '长篇.txt',
    size: bytes.length,
    encoding: 'utf-8',
    text,
    bytes,
    addedAt: 1,
    lastOpenedAt: 2,
  }
  const library = readerLibrary()
  await library.saveBook(stored)
  await library.setLastBook(stored.id)
  const wrapper = mount(App, { props: { library } })
  await flushPromises()
  return wrapper
}

function buttonByText(wrapper: VueWrapper, label: string): DOMWrapper<HTMLButtonElement> {
  const found = wrapper.findAll('button').find((button) => button.text() === label)
  if (!found) throw new Error(`找不到按钮：${label}`)
  return found as DOMWrapper<HTMLButtonElement>
}

function rootStyle(wrapper: VueWrapper): CSSStyleDeclaration {
  return (wrapper.find('.app').element as HTMLElement).style
}

async function pressKey(key: string): Promise<void> {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }))
  await flushPromises()
}

/** 改键录制时用：从 body 派发，事件才会走「window 捕获 → body」这条路 */
async function pressKeyOnBody(key: string): Promise<void> {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await flushPromises()
}

beforeEach(() => {
  clearStorage()
  store = memoryStorage()
})

describe('目录（B3）', () => {
  it('隐藏后文时标题和筛选均不泄露，按序号仍可定位', async () => {
    const wrapper = await mountApp()
    await pressKey('d')
    await wrapper.get('.filters input[type=checkbox]').setValue(true)
    expect(loadUiPrefs().hideFuture).toBe(true)
    expect(wrapper.get('.toc').html()).not.toContain('重逢')
    await wrapper.get('.filters input[type=search]').setValue('重逢')
    expect(wrapper.findAll('.toc-item')).toHaveLength(0)
    await wrapper.get('.filters input[type=search]').setValue('2')
    await wrapper.get('.toc-item').trigger('click')
    expect(wrapper.get('.chapter-name').text()).toContain('重逢')
  })

  it('列出全部章节、当前章高亮，点第 3 章直接到位', async () => {
    const wrapper = await mountApp()
    expect(wrapper.find('.toc').exists()).toBe(false)

    await buttonByText(wrapper, '目录').trigger('click')
    const items = wrapper.findAll('.toc-item')
    expect(items).toHaveLength(5)
    expect(items[0].classes()).toContain('active')
    expect(items[2].text()).toContain('第三章 远行')

    await items[2].trigger('click')
    expect(wrapper.find('.chapter-name').text()).toBe('第三章 远行')
    expect(wrapper.findAll('.toc-item')[2].classes()).toContain('active')
    expect(wrapper.find('.pos').text()).toMatch(/^第 3\/5 章 · 全书 \d+%$/)
  })

  it('Esc 收起目录', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, '目录').trigger('click')
    expect(wrapper.find('.toc').exists()).toBe(true)
    await pressKey('Escape')
    expect(wrapper.find('.toc').exists()).toBe(false)
  })

  it('章内重抄的标题行不额外长章节，目录只列真实章节', async () => {
    const wrapper = await mountApp(
      [
        ' 第53章 请神 ',
        '    第53章 请神',
        '正文一。',
        '',
        '第54章 桃叶见桃花',
        '（一）小标题不算章节',
        '一、也不算',
        '正文二。',
      ].join('\n'),
    )
    await buttonByText(wrapper, '目录').trigger('click')
    const items = wrapper.findAll('.toc-item')
    expect(items).toHaveLength(2)
    expect(items[0].text()).toContain('第53章 请神')
    expect(items[1].text()).toContain('第54章 桃叶见桃花')
    expect(wrapper.find('.toc-foot').text()).toContain('共 2 章')
  })

  it('目录宽度可以用鼠标拖拽，松手后落盘', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, '目录').trigger('click')
    const toc = wrapper.find('.toc')
    expect((toc.element as HTMLElement).style.width).toBe('260px')

    await toc.find('.toc-resizer').trigger('mousedown', { clientX: 300 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 420 }))
    await flushPromises()
    expect((toc.element as HTMLElement).style.width).toBe('380px')

    // 拖动中不写盘，松手才写
    expect(loadUiPrefs().tocWidth).toBe(260)
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 420 }))
    await flushPromises()
    expect(loadUiPrefs().tocWidth).toBe(380)

    // 拖过头收进合法区间
    await toc.find('.toc-resizer').trigger('mousedown', { clientX: 300 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5000 }))
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 5000 }))
    await flushPromises()
    expect((toc.element as HTMLElement).style.width).toBe('560px')
    expect(loadUiPrefs().tocWidth).toBe(560)
  })
})

describe('导航（B5）', () => {
  it('← / → 翻章，读完一章不用离开键盘', async () => {
    const wrapper = await mountApp()
    await pressKey('ArrowRight')
    expect(wrapper.find('.chapter-name').text()).toBe('第二章 重逢')
    await pressKey('ArrowRight')
    expect(wrapper.find('.chapter-name').text()).toBe('第三章 远行')
    await pressKey('ArrowLeft')
    expect(wrapper.find('.chapter-name').text()).toBe('第二章 重逢')
  })

  it('空格 / PageDown / PageUp / Home / End 都不报错，也不改变章节', async () => {
    const wrapper = await mountApp()
    for (const key of [' ', 'PageDown', 'PageUp', 'Home', 'End']) {
      await pressKey(key)
    }
    expect(wrapper.find('.chapter-name').text()).toBe('第一章 初见')
  })

  it('首尾不越界', async () => {
    const wrapper = await mountApp()
    await pressKey('ArrowLeft')
    expect(wrapper.find('.chapter-name').text()).toBe('第一章 初见')
    for (let i = 0; i < 8; i++) await pressKey('ArrowRight')
    expect(wrapper.find('.chapter-name').text()).toBe('第五章 结尾')
    expect(wrapper.find('.pos').text()).toBe('第 5/5 章 · 全书 100%')
  })
})

describe('排版（B4）', () => {
  it('拖字号滑块：正文 CSS 变量与本地设置同时更新', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, '排版').trigger('click')

    const fontSize = wrapper.findAll('.panel input[type="range"]')[0]
    expect(fontSize.attributes('max')).toBe('30')
    ;(fontSize.element as HTMLInputElement).value = '22'
    await fontSize.trigger('input')

    expect(rootStyle(wrapper).getPropertyValue('--reader-size')).toBe('22px')
    expect(loadSettings()?.fontSize).toBe(22)
  })

  it('字体 / 缩进 / 行距 / 页宽 / 段间距都能改并落盘', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, '排版').trigger('click')

    const selects = wrapper.findAll('.panel select')
    ;(selects[0].element as HTMLSelectElement).value = 'hei'
    await selects[0].trigger('change')
    ;(selects[1].element as HTMLSelectElement).value = '0'
    await selects[1].trigger('change')

    const ranges = wrapper.findAll('.panel input[type="range"]')
    for (const [index, value] of [
      [1, '2.2'],
      [2, '48'],
      [3, '1.2'],
    ] as const) {
      ;(ranges[index].element as HTMLInputElement).value = value
      await ranges[index].trigger('input')
    }

    const style = rootStyle(wrapper)
    expect(style.getPropertyValue('--reader-line')).toBe('2.2')
    expect(style.getPropertyValue('--reader-width')).toBe('48em')
    expect(style.getPropertyValue('--reader-para-gap')).toBe('1.2em')
    expect(style.getPropertyValue('--reader-indent')).toBe('0em')
    expect(style.getPropertyValue('--reader-font')).toContain('YaHei')
    expect(loadSettings()).toMatchObject({
      lineHeight: 2.2,
      maxWidth: 48,
      paragraphSpacing: 1.2,
      indent: 0,
      fontFamily: 'hei',
    })
  })

  it('恢复默认把设置放回初始值', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, '排版').trigger('click')
    const ranges = wrapper.findAll('.panel input[type="range"]')
    ;(ranges[0].element as HTMLInputElement).value = '28'
    await ranges[0].trigger('input')
    expect(loadSettings()?.fontSize).toBe(28)

    await buttonByText(wrapper, '恢复默认').trigger('click')
    expect(loadSettings()?.fontSize).toBe(18)
    expect(rootStyle(wrapper).getPropertyValue('--reader-size')).toBe('18px')
  })
})

describe('编码切换接进界面（B1）', () => {
  it('在排版面板里换编码，正文跟着重解码，位置仍记在原处', async () => {
    const wrapper = await mountApp()
    const bookId = computeBookId(encoder.encode(TOC_NOVEL))
    await pressKey('ArrowRight')
    expect(wrapper.find('.chapter-name').text()).toBe('第二章 重逢')

    await buttonByText(wrapper, '排版').trigger('click')

    const encodingSelect = wrapper.findAll('.panel select')[2]
    expect(encodingSelect.attributes('disabled')).toBeUndefined()
    ;(encodingSelect.element as HTMLSelectElement).value = 'gbk'
    await encodingSelect.trigger('change')
    await flushPromises()

    expect(wrapper.find('.para').text()).not.toBe('正文二。')
    expect((await readerLibrary().loadProgress(bookId))?.chapterIndex).toBe(1)

    // 换回正确编码：回到第二章，位置没丢（B1 的验收点）
    ;(encodingSelect.element as HTMLSelectElement).value = 'utf-8'
    await encodingSelect.trigger('change')
    await flushPromises()
    expect(wrapper.find('.chapter-name').text()).toBe('第二章 重逢')
  })

  it('没有原始字节的老缓存：编码下拉框禁用并说明原因', async () => {
    const bytes = encoder.encode(TOC_NOVEL)
    const stored: StoredBook = {
      id: 'hash-cached',
      name: '老缓存.txt',
      size: bytes.length,
      encoding: 'utf-8',
      text: TOC_NOVEL,
      addedAt: 1,
      lastOpenedAt: 2,
    }
    const library = createLibrary({ indexedDb: null, storage: memoryStorage() })
    await library.saveBook(stored)
    await library.setLastBook(stored.id)
    const wrapper = mount(App, { props: { library } })
    await flushPromises()

    await buttonByText(wrapper, '排版').trigger('click')
    const encodingSelect = wrapper.findAll('.panel select')[2]
    expect(encodingSelect.attributes('disabled')).toBeDefined()
    expect(wrapper.find('.panel .hint').text()).toContain('重新拖入原文件')
  })
})

describe('主题（C1）', () => {
  it('默认日间；换夜间 / 护眼 / 跟随系统都落到 html 上并落盘', async () => {
    const wrapper = await mountApp()
    expect(document.documentElement.dataset.theme).toBe('light')

    await buttonByText(wrapper, '排版').trigger('click')
    const theme = wrapper.findAll('.panel select')[3]

    ;(theme.element as HTMLSelectElement).value = 'dark'
    await theme.trigger('change')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(loadSettings()?.theme).toBe('dark')

    ;(theme.element as HTMLSelectElement).value = 'sepia'
    await theme.trigger('change')
    expect(document.documentElement.dataset.theme).toBe('sepia')

    ;(theme.element as HTMLSelectElement).value = 'auto'
    await theme.trigger('change')
    // jsdom 没有 matchMedia，「跟随系统」按浅色算，不该炸
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(loadSettings()?.theme).toBe('auto')
  })

  it('T 键循环主题，不动正文', async () => {
    const wrapper = await mountApp()
    await pressKey('t')
    expect(document.documentElement.dataset.theme).toBe('sepia')
    expect(wrapper.find('.chapter-name').text()).toBe('第一章 初见')
    await pressKey('t')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})

describe('沉浸模式（C2）', () => {
  it('M 键开沉浸：工具栏收起，鼠标靠顶 / 靠底才露出来；Esc 退出', async () => {
    const wrapper = await mountApp()
    await pressKey('m')

    expect(loadUiPrefs().immersive).toBe(true)
    expect(wrapper.find('.app').classes()).toContain('immersive')
    expect(wrapper.find('.bar').classes()).toContain('hidden')
    expect(wrapper.find('.status').classes()).toContain('hidden')

    await wrapper.find('.app').trigger('mousemove', { clientY: 12 })
    expect(wrapper.find('.bar').classes()).not.toContain('hidden')
    expect(wrapper.find('.status').classes()).toContain('hidden')

    await wrapper.find('.app').trigger('mousemove', { clientY: window.innerHeight - 10 })
    expect(wrapper.find('.status').classes()).not.toContain('hidden')

    await wrapper.find('.app').trigger('mouseleave')
    expect(wrapper.find('.bar').classes()).toContain('hidden')
    expect(wrapper.find('.status').classes()).toContain('hidden')

    await pressKey('Escape')
    expect(loadUiPrefs().immersive).toBe(false)
    expect(wrapper.find('.app').classes()).not.toContain('immersive')
  })
})

describe('快捷键（C3）', () => {
  it('默认键位：d 目录、w 排版、b 书签、r 最近，再按一次收起', async () => {
    const wrapper = await mountApp()

    await pressKey('d')
    expect(wrapper.find('.toc').exists()).toBe(true)
    await pressKey('d')
    expect(wrapper.find('.toc').exists()).toBe(false)

    await pressKey('w')
    expect(wrapper.find('.panel').exists()).toBe(true)
    await pressKey('Escape')
    expect(wrapper.find('.panel').exists()).toBe(false)

    await pressKey('b')
    expect(wrapper.find('.bookmarks').exists()).toBe(true)
    await pressKey('Escape')

    await pressKey('r')
    await flushPromises()
    expect(wrapper.find('.recent').exists()).toBe(true)
  })

  it('自己改键：录一个新键，旧键失效、新键生效；撞键被拒绝；能恢复默认', async () => {
    const wrapper = await mountApp()
    await pressKey('w')
    await buttonByText(wrapper, '快捷键').trigger('click')
    expect(wrapper.find('.shortcuts').exists()).toBe(true)

    const tocRow = wrapper.findAll('.shortcuts .row').find((row) => row.text().includes('目录'))!
    await tocRow.find('.set').trigger('click')
    await pressKeyOnBody('k')
    expect(loadShortcuts().toc).toEqual(['k'])
    // 结果统一走浮层回执（N4）：面板不再自建第五条通道
    expect(wrapper.find('.toast-float').text()).toContain('目录')

    // w 是「排版与设置」的键，改键撞上要被拒绝
    await tocRow.find('.set').trigger('click')
    await pressKeyOnBody('w')
    expect(loadShortcuts().toc).toEqual(['k'])
    expect(wrapper.find('.toast-float').text()).toContain('排版与设置')

    await wrapper.findAll('.shortcuts button').find((item) => item.text() === '恢复默认')!.trigger('click')
    await flushPromises()
    expect(loadShortcuts().toc).toEqual(['d'])
    expect(wrapper.find('.toast-float').text()).toContain('已恢复默认键位')

    await pressKey('Escape')
    await pressKey('d')
    expect(wrapper.find('.toc').exists()).toBe(true)
  })
})

describe('「刚发生了什么」（N4）', () => {
  it('状况在状态栏、回执在浮层，谁也不顶掉谁', async () => {
    // 一本书：读得到、写不进去（配额满）
    const base = memoryStorage()
    let blockWrites = false
    const flaky: Storage = {
      ...base,
      get length() {
        return base.length
      },
      key: (index) => base.key(index),
      setItem: (key, value) => {
        if (blockWrites) throw new Error('存储空间不足')
        base.setItem(key, value)
      },
    }
    const library = createLibrary({ indexedDb: null, storage: flaky })
    const bytes = encoder.encode(TOC_NOVEL)
    const stored: StoredBook = {
      id: computeBookId(bytes),
      name: '长篇.txt',
      size: bytes.length,
      encoding: 'utf-8',
      text: TOC_NOVEL,
      bytes,
      addedAt: 1,
      lastOpenedAt: 2,
    }
    await library.saveBook(stored)
    await library.setLastBook(stored.id)
    blockWrites = true

    const wrapper = mount(App, { props: { library } })
    await flushPromises()

    // 状况：这本书没能存到本机，停在状态栏
    expect(wrapper.find('.status .notice').text()).toContain('没能存到本机')

    // 回执：换主题，浮在最上层（书签面板 / 沉浸模式也盖不住）
    await pressKey('t')
    expect(wrapper.find('.toast-float').text()).toContain('主题')

    // 两格同时在：回执没把状况顶掉——以前靠两处 if (!notice.value) 手工维持的正是这件事
    expect(wrapper.find('.status .notice').text()).toContain('没能存到本机')
  })
})

describe('连续阅读（C4）', () => {
  it('正文里连着渲染下一章，滚动条一路往下就接上了', async () => {
    const wrapper = await mountApp()
    const sections = wrapper.findAll('[data-chapter]')
    expect(sections.length).toBeGreaterThan(1)
    expect(sections[0].find('.chapter-title').text()).toBe('第一章 初见')
    expect(sections[1].find('.chapter-title').text()).toBe('第二章 重逢')
    expect(sections[1].find('.para').text()).toBe('正文二。')
  })

  it('翻到下一章时窗口跟着往后长，当前章高亮与位置提示同步', async () => {
    const wrapper = await mountApp()
    await pressKey('ArrowRight')
    await pressKey('ArrowRight')
    expect(wrapper.find('.chapter-name').text()).toBe('第三章 远行')
    expect(wrapper.findAll('[data-chapter="3"]').length).toBe(1)
    expect(wrapper.find('.pos').text()).toMatch(/^第 3\/5 章 · 全书 \d+%$/)
  })
})

describe('最近打开列表（C5）', () => {
  it('误拖 JSON 打开恢复入口，不作为小说写入', async () => {
    const wrapper = await mountApp()
    const before = await readerLibrary().listBooks()
    await wrapper.get('.app').trigger('drop', { dataTransfer: { files: [new File(['{}'], '备份.json')] } })
    await flushPromises()
    expect(wrapper.get('.recent').text()).toContain('恢复备份')
    expect(await readerLibrary().listBooks()).toEqual(before)
  })

  const OTHER_NOVEL = ['第一章 另一本', '别的正文。', '', '第二章 结束', '收尾。'].join('\n')

  async function mountTwoBooks() {
    const library = createLibrary({ indexedDb: null, storage: memoryStorage() })
    const bytesA = encoder.encode(TOC_NOVEL)
    const bytesB = encoder.encode(OTHER_NOVEL)
    const idA = computeBookId(bytesA)
    const idB = computeBookId(bytesB)
    const books: StoredBook[] = [
      {
        id: idA,
        name: '长篇.txt',
        size: bytesA.length,
        encoding: 'utf-8',
        text: TOC_NOVEL,
        bytes: bytesA,
        addedAt: 1,
        lastOpenedAt: 1,
      },
      {
        id: idB,
        name: '另一本.txt',
        size: bytesB.length,
        encoding: 'utf-8',
        text: OTHER_NOVEL,
        bytes: bytesB,
        addedAt: 2,
        lastOpenedAt: 2,
      },
    ]
    for (const book of books) await library.saveBook(book)
    await library.setLastBook(idA)
    const wrapper = mount(App, { props: { library } })
    await flushPromises()
    return { wrapper, library, idA, idB }
  }

  function rowOf(wrapper: VueWrapper, name: string): DOMWrapper<HTMLElement> {
    const row = wrapper.findAll('.recent .row').find((item) => item.text().includes(name))
    if (!row) throw new Error(`最近列表里没有 ${name}`)
    return row as DOMWrapper<HTMLElement>
  }

  it('列出本机的书与进度，点一本就切过去，各自的位置都不丢', async () => {
    const { wrapper } = await mountTwoBooks()
    await pressKey('ArrowRight')

    await pressKey('r')
    await flushPromises()
    expect(wrapper.findAll('.recent .row')).toHaveLength(2)
    expect(rowOf(wrapper, '长篇.txt').text()).toContain('第 2/5 章')
    expect(rowOf(wrapper, '长篇.txt').text()).toContain('在读')

    await rowOf(wrapper, '另一本.txt').find('.open').trigger('click')
    await flushPromises()
    expect(wrapper.find('.book-name').text()).toBe('另一本.txt')
    expect(wrapper.find('.chapter-name').text()).toBe('第一章 另一本')
    expect(wrapper.find('.recent').exists()).toBe(false)

    await pressKey('r')
    await flushPromises()
    expect(rowOf(wrapper, '另一本.txt').text()).toContain('在读')
    expect(rowOf(wrapper, '长篇.txt').text()).toContain('第 2/5 章')
  })

  it('删掉一本：本机记录没了，当前在读的那本删了也不打断这次阅读', async () => {
    const { wrapper, library, idA, idB } = await mountTwoBooks()
    await pressKey('r')
    await flushPromises()

    await rowOf(wrapper, '另一本.txt').find('.del').trigger('click')
    expect(await library.getBook(idB)).not.toBeNull()
    await buttonByText(wrapper, '取消').trigger('click')
    await rowOf(wrapper, '另一本.txt').find('.del').trigger('click')
    await buttonByText(wrapper, '确认删除').trigger('click')
    await flushPromises()
    expect(await library.getBook(idB)).toBeNull()
    expect(rowOf(wrapper, '长篇.txt').text()).toContain('长篇.txt')
    expect(wrapper.findAll('.recent .row')).toHaveLength(1)

    await rowOf(wrapper, '长篇.txt').find('.del').trigger('click')
    await buttonByText(wrapper, '确认删除').trigger('click')
    await flushPromises()
    expect(await library.listBooks()).toEqual([])
    expect(await library.getBook(idA)).toBeNull()
    expect(wrapper.find('.chapter-name').text()).toBe('第一章 初见')
    expect(wrapper.find('.toast-float').text()).toContain('已从本机删掉')
    await pressKey('Escape')
    await pressKey('ArrowRight')
    await pressKey('a')
    expect(await library.loadBookmarks(idA)).toEqual([])
    expect(await library.loadProgress(idA)).toBeNull()
  })
})

describe('书签（C7）', () => {
  it('A 加书签并落盘，书签列表点一条跳回去，也能删掉', async () => {
    const wrapper = await mountApp()
    const bookId = computeBookId(encoder.encode(TOC_NOVEL))

    await pressKey('ArrowRight')
    await pressKey('a')
    const saved = await readerLibrary().loadBookmarks(bookId)
    expect(saved).toHaveLength(1)
    expect(saved[0]?.chapterTitle).toBe('第二章 重逢')
    expect(saved[0]?.excerpt).toBe('正文二。')
    expect(wrapper.find('.toast-float').text()).toContain('已加书签')

    await pressKey('ArrowRight')
    expect(wrapper.find('.chapter-name').text()).toBe('第三章 远行')

    await pressKey('b')
    expect(wrapper.find('.bookmarks').exists()).toBe(true)
    expect(wrapper.find('.bookmarks .row').text()).toContain('第二章 重逢')

    await wrapper.find('.bookmarks .row .open').trigger('click')
    expect(wrapper.find('.chapter-name').text()).toBe('第二章 重逢')
    expect(wrapper.find('.bookmarks').exists()).toBe(false)

    await pressKey('b')
    await wrapper.find('.bookmarks .row .del').trigger('click')
    await flushPromises()
    expect(await readerLibrary().loadBookmarks(bookId)).toEqual([])
    expect(wrapper.find('.bookmarks .empty').text()).toContain('还没有书签')
  })

  it('换一本书不串书签：各是各的', async () => {
    await mountApp()
    const bookId = computeBookId(encoder.encode(TOC_NOVEL))
    await pressKey('a')
    expect(await readerLibrary().loadBookmarks(bookId)).toHaveLength(1)
    expect(await readerLibrary().loadBookmarks('hash-other')).toEqual([])
  })

  it('书签面板里点「加书签」也有反馈：提示浮在面板之上，不在面板里面', async () => {
    const wrapper = await mountApp()
    const bookId = computeBookId(encoder.encode(TOC_NOVEL))
    await pressKey('b')
    expect(wrapper.find('.bookmarks').exists()).toBe(true)

    await wrapper.find('.bookmarks .add').trigger('click')
    await flushPromises()
    const toast = wrapper.find('.toast-float')
    expect(toast.exists()).toBe(true)
    expect(toast.text()).toContain('已加书签')
    expect(toast.text()).toContain('第一章 初见')
    // 提示是 app 这一层的浮层：书签卡片盖不住它
    expect(wrapper.find('.bookmarks').element.contains(toast.element)).toBe(false)
    expect(wrapper.findAll('.bookmarks .row')).toHaveLength(1)
    expect(await readerLibrary().loadBookmarks(bookId)).toHaveLength(1)
  })

  it('同一个位置重复加书签：提示「已经有了」而不是没反应', async () => {
    const wrapper = await mountApp()
    await pressKey('a')
    expect(wrapper.find('.toast-float').text()).toContain('已加书签')

    await pressKey('a')
    expect(wrapper.find('.toast-float').text()).toContain('已经有了')
    expect(
      await readerLibrary().loadBookmarks(computeBookId(encoder.encode(TOC_NOVEL))),
    ).toHaveLength(1)
  })

  it('书签存不下时给出失败提示，不动已有的书签列表', async () => {
    // 后端写到一半开始拒收书签：模拟容量满 / 存储被禁
    const base = memoryStorage()
    let blockBookmarks = false
    const flaky: Storage = {
      ...base,
      setItem: (key, value) => {
        if (blockBookmarks && key.includes('bookmarks')) throw new Error('存储空间不足')
        base.setItem(key, value)
      },
    }
    const library = createLibrary({ indexedDb: null, storage: flaky })
    const bytes = encoder.encode(TOC_NOVEL)
    const stored: StoredBook = {
      id: computeBookId(bytes),
      name: '长篇.txt',
      size: bytes.length,
      encoding: 'utf-8',
      text: TOC_NOVEL,
      bytes,
      addedAt: 1,
      lastOpenedAt: 2,
    }
    await library.saveBook(stored)
    await library.setLastBook(stored.id)
    const wrapper = mount(App, { props: { library } })
    await flushPromises()

    await pressKey('a')
    expect(await library.loadBookmarks(stored.id)).toHaveLength(1)

    blockBookmarks = true
    await pressKey('ArrowRight')
    await pressKey('a')
    expect(wrapper.find('.toast-float').text()).toContain('书签没存下')
    expect(wrapper.find('.toast-float').text()).toContain('放不下')

    // 内存里的列表没被写坏：还是第一章那一条
    await pressKey('b')
    expect(wrapper.findAll('.bookmarks .row')).toHaveLength(1)
    expect(wrapper.find('.bookmarks .row').text()).toContain('第一章 初见')
    expect(await library.loadBookmarks(stored.id)).toHaveLength(1)
  })
})

it('离开七天后回顾只显示进度前原文，跳转可后退、前进和 Esc 返回', async () => {
  const id = computeBookId(encoder.encode(TOC_NOVEL))
  await readerLibrary().saveProgress(id, {chapterIndex: 3, paragraphIndex: 0, updatedAt: Date.now() - 8*86400000})
  const wrapper = await mountApp()
  expect(wrapper.get('.welcome').text()).toContain('8 天')
  await buttonByText(wrapper, '已离开 8 天 · 回顾前文').trigger('click')
  const recap = wrapper.get('.recap')
  expect(recap.text()).toContain('正文三')
  expect(recap.text()).not.toContain('正文四')
  expect(recap.text()).not.toContain('第五章')
  await buttonByText(wrapper, '第一章 初见').trigger('click')
  await pressKey('ArrowRight')
  expect(wrapper.get('.chapter-name').text()).toContain('第二章')
  await wrapper.get('[aria-label="后退"]').trigger('click')
  expect(wrapper.get('.chapter-name').text()).toContain('第一章')
  await wrapper.get('[aria-label="前进"]').trigger('click')
  await pressKey('Escape')
  expect(wrapper.get('.chapter-name').text()).toContain('第四章')
  expect(wrapper.find('.return').exists()).toBe(false)
  wrapper.unmount()
})

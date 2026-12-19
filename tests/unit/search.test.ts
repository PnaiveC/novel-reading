import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import SearchPanel from '../../src/components/SearchPanel.vue'
import { findPassages, snippet } from '../../src/core/search'

const lines = [['甲初见', '乙'], ['甲再见', '甲身世', '结局'], ['甲后来']]
const origin = { chapterIndex: 1, paragraphIndex: 1 }

it('以当前段为排他上界，最近在前，全书模式可见后文', async () => {
  expect(await findPassages(lines, '甲', origin, () => false)).toEqual([
    { chapterIndex: 1, paragraphIndex: 0 }, { chapterIndex: 0, paragraphIndex: 0 },
  ])
  expect(await findPassages(lines, '甲', null, () => false)).toHaveLength(4)
  expect(await findPassages(lines, '', { chapterIndex: 0, paragraphIndex: 0 }, () => false)).toEqual([])
})

it('长篇可中止，回顾最多八段，长段截取命中位置', async () => {
  const long = [Array(6000).fill('词')]
  expect(await findPassages(long, '词', null, () => true)).toEqual([])
  expect(await findPassages(long, '', null, () => false)).toHaveLength(8)
  expect(snippet('前'.repeat(300) + '甲乙' + '后'.repeat(90), '甲乙')).toEqual({
    left: '…' + '前'.repeat(32), match: '甲乙', right: '后'.repeat(62) + '…',
  })
})

it('预览上下文不会泄露下一段，切换全书可按最早排序和跳转', async () => {
  const wrapper = mount(SearchPanel, { props: {
    chapters: lines.map((_, i) => ({ title: String(i), content: '', startLine: i })),
    lines, origin, initial: '甲',
  } })
  await new Promise(resolve => setTimeout(resolve, 210))
  expect(wrapper.findAll('mark')).toHaveLength(2)
  expect(wrapper.text()).not.toContain('身世')
  await wrapper.get('input[type=checkbox]').setValue(true)
  await new Promise(resolve => setTimeout(resolve, 210))
  expect(wrapper.findAll('mark')).toHaveLength(4)
  await wrapper.get('.summary button').trigger('click')
  await wrapper.get('.result').trigger('click')
  expect(wrapper.emitted('pick')?.[0]).toEqual([{ chapterIndex: 0, paragraphIndex: 0 }])
  wrapper.unmount()
})

import { expect, it } from 'vitest'
import { inspectContents } from '../../src/core/contents'

it('识别中文、全角数字、跳号、重号与空章，遇到分卷重置', () => {
  const titles = ['第九十九章', '第一百章', '第１０２章', '第一百零二章', '第二卷', '第300章', '尾声']
  const chapters = titles.map((title, i) => ({ title, startLine: i, content: i === 6 ? ' ' : '正文' }))
  expect(inspectContents(chapters)).toEqual(['', '', '章号跳跃 · 100 → 102', '与上一章同号', '', '', '正文为空'])
})

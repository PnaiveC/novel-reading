import type { Chapter } from './chapterParser'

const digits = '零一二三四五六七八九'
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

function numberOf(title: string) {
  const raw = title.normalize('NFKC').match(/^第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章/)?.[1]
  if (!raw) return null
  if (/^\d+$/.test(raw)) return Number(raw)
  if (/\d/.test(raw)) return null
  const chars = raw.replaceAll('两', '二').replaceAll('〇', '零')
  if (!/[十百千]/.test(chars)) return Number([...chars].map(char => digits.indexOf(char)).join(''))
  let total = 0
  let digit = 0
  for (const char of chars) {
    if (units[char]) {
      total += (digit || 1) * units[char]
      digit = 0
    } else digit = digits.indexOf(char)
  }
  return total + digit
}

/** 只提示相邻、明确编号的章节，不修改原文，不跨卷猜测。 */
export function inspectContents(chapters: readonly Chapter[]) {
  let previous: number | null = null
  return chapters.map(({ title, content }) => {
    const n = numberOf(title)
    const before = previous
    previous = n
    if (!content.trim()) return '正文为空'
    if (n === null || before === null) return ''
    if (n === before) return '与上一章同号'
    if (n > before + 1) return '章号跳跃 · ' + before + ' → ' + n
    return ''
  })
}

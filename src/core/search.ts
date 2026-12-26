export interface Location {
  offset?: number
  chapterIndex: number
  paragraphIndex: number
}

export function precedes(point: Location, limit: Location | null) {
  return !limit || point.chapterIndex < limit.chapterIndex ||
    (point.chapterIndex === limit.chapterIndex && point.paragraphIndex < limit.paragraphIndex)
}

/** 从近到远扫描，空查询只回顾最近八段。仅保存坐标，按需切片展示。 */
export async function findPassages(
  lines: readonly string[][], query: string, limit: Location | null, cancelled: () => boolean,
) {
  const hits: Location[] = []
  let scanned = 0
  for (let c = limit?.chapterIndex ?? lines.length - 1; c >= 0; c--) {
    const chapter = lines[c] ?? []
    const end = c === limit?.chapterIndex ? Math.min(chapter.length, limit.paragraphIndex) : chapter.length
    for (let p = end - 1; p >= 0; p--) {
      if (chapter[p].includes(query)) hits.push({ chapterIndex: c, paragraphIndex: p })
      if (!query && hits.length === 8) return hits
      if (++scanned % 5000 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0))
        if (cancelled()) return []
      }
    }
  }
  return hits
}

export function snippet(text: string, query: string) {
  const at = Math.max(0, text.indexOf(query))
  const start = Math.max(0, at - 32)
  const end = at + query.length + 62
  return {
    left: (start ? '…' : '') + text.slice(start, at),
    match: query,
    right: text.slice(at + query.length, end) + (end < text.length ? '…' : ''),
  }
}

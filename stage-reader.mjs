import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'

// 只复制已核对的单文件，防止 dist 中的本地调试材料被发布。
const html = readFileSync('dist/index.html')
assert(html.length && html.equals(readFileSync('index.html')), '请先构建并核对交付文件')
const dir = '.cloudflare/reader-only'
mkdirSync(dir, { recursive: true })
copyFileSync('dist/index.html', dir + '/index.html')
writeFileSync(dir + '/_headers', `/*
  X-Robots-Tag: noindex, nofollow, noarchive
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Cache-Control: private, no-store
`)
assert.deepEqual(readdirSync(dir).sort(), ['_headers', 'index.html'], '发布目录含额外文件，停止发布')
assert(readFileSync(dir + '/index.html').equals(html))
console.log(createHash('sha256').update(html).digest('hex'))

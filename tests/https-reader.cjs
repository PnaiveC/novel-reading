// 在临时浏览器中从双击版导出，再向同一浏览器的空 HTTPS 书库恢复。
const { chromium } = require('playwright')
const { createServer } = require('node:https')
const { execFileSync } = require('node:child_process')
const { readFileSync, mkdtempSync, unlinkSync, rmdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')

function localServer(html) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-https-'))
  const key = join(dir,'key.pem')
  const cert = join(dir,'cert.pem')
  try {
    execFileSync('openssl', ['req','-config','-','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-subj','/CN=localhost','-keyout',key,'-out',cert], {input:'[req]\ndistinguished_name=dn\n[dn]\n'})
    return createServer({key:readFileSync(key),cert:readFileSync(cert)}, (req,res)=>{
      if (req.method !== 'GET' || !['/','/index.html'].includes(req.url)) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(html)
    })
  } finally {
    for (const path of [key,cert]) {
      try { unlinkSync(path) } catch (e) { if (e.code !== 'ENOENT') throw e }
    }
    rmdirSync(dir)
  }
}

async function check(browser, origin) {
  const context = await browser.newContext({ignoreHTTPSErrors:true,hasTouch:true,
    viewport:{width:390,height:844}})
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  const unexpected = []
  await context.route('**/*', route=>{
    const url = route.request().url()
    if (url.startsWith('file:') || url.startsWith('blob:') ||
        (url === origin+'/' && route.request().method()==='GET')) return route.continue()
    unexpected.push(url)
    return route.abort()
  })
  const tap = name=>page.getByRole('button',{name,exact:true}).tap()
  const backup = async ()=>{
    await tap('最近')
    const pending = page.waitForEvent('download')
    await tap('备份在读')
    const file = await pending
    return readFileSync(await file.path())
  }
  await page.goto(pathToFileURL(resolve('index.html')).href)
  const book = Array.from({length:9},(_,i)=>'第'+(i+1)+'章 测试\n'+'明月照山川。\n'.repeat(60)).join('\n')
  await page.locator('.file-input').setInputFiles({name:'跨端.txt',mimeType:'text/plain',buffer:Buffer.from(book)})
  await page.getByLabel('全书进度').fill('5000')
  await tap('跳转')
  await page.waitForTimeout(300)
  await page.keyboard.press('a')
  await page.locator('.bar .count').waitFor()
  const data = await backup()
  const source = JSON.parse(data).items[0]
  assert.equal(source.progress.chapterIndex,4)
  assert.equal(source.bookmarks.length,1)
  await page.goto(origin+'/')
  await tap('本机书库与备份')
  await page.locator('.recent .empty').waitFor()
  page.on('dialog', dialog=>dialog.accept())
  const restore = async ()=>{
    await page.locator('.recent input[type=file]').setInputFiles({name:'单书.json',mimeType:'application/json',buffer:data})
  }
  await restore()
  await tap('取消恢复')
  await page.locator('.recent .empty').waitFor()
  await restore()
  await tap('确认恢复')
  await page.getByText(/已新增 1 本/).waitFor()
  await restore()
  await page.getByText(/共有 1 · 仅本机 0 · 仅备份 0/).waitFor()
  await tap('确认恢复')
  await page.getByText(/已新增 0 本/).waitFor()
  assert.equal(await page.locator('.recent .row').count(),1)
  await page.locator('.recent .open').tap()
  await page.locator('.chapter-name').waitFor()
  await page.setViewportSize({width:844,height:390})
  await page.waitForTimeout(300)
  await page.reload()
  await page.locator('.bar .count').waitFor()
  const target = JSON.parse(await backup()).items[0]
  assert.equal(target.book.id,source.book.id)
  assert.deepEqual(target.bookmarks,source.bookmarks)
  for (const key of ['chapterIndex','paragraphIndex','offset']) assert.equal(target.progress[key],source.progress[key])
  assert.deepEqual(unexpected,[])
  console.log('HTTPS 空库恢复、重复导入、横屏重载、进度和书签一致，无额外页面请求')
}

;(async()=>{
  const html = readFileSync('dist/index.html')
  assert(html.equals(readFileSync('index.html')))
  const server = localServer(html)
  await new Promise((ok,fail)=>server.once('error',fail).listen(18443,'127.0.0.1',ok))
  let browser
  try {
    browser = await chromium.launch({channel:'msedge'})
    await check(browser,'https://127.0.0.1:18443')
  } finally {
    await browser?.close()
    server.close()
  }
})().catch(e=>{ console.error(e); process.exitCode=1 })

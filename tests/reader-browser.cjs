// 用独立安装的 Playwright 跑本地交付文件，不读个人浏览器配置。
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const url = require('node:url').pathToFileURL(require('node:path').resolve('index.html')).href

async function pageFor(browser) {
  const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 844 }, hasTouch: true })
  page.setDefaultTimeout(8000)
  page.on('pageerror', err => console.error(err))
  await page.goto(url)
  return page
}

async function check(browser) {
  const p = await pageFor(browser)
  const click = name => p.getByRole('button', { name, exact: true }).tap()
  const pause = () => p.waitForTimeout(220)
  const title = () => p.locator('.chapter-name').innerText()
  const file = async text => {
    await p.locator('.file-input').setInputFiles({name:'合成.txt',mimeType:'text/plain',buffer:Buffer.from(text)})
    await p.locator('.para').first().waitFor()
    await pause()
  }
  await file(Array.from({length:805},(_,i)=>'第'+(i+1)+'章 行路\n'+(i===119?'故人来访\n':'')+
    '一江春水向东流。\n'.repeat(50)).join('\n'))
  await click('目录')
  await p.locator('.toc-item').nth(799).tap()
  await pause()
  await p.locator('[data-chapter="799"] [data-p="11"]').evaluate(el=>el.scrollIntoView())
  await pause()
  const visit = async () => {
    await click('搜索')
    await p.locator('.search input[type=search]').fill('故人')
    await p.locator('.result').first().tap()
    await pause()
    assert.match(await title(), /第120章/)
    await p.locator('.reader').evaluate(el=>el.scrollTop+=350)
    await pause()
  }
  await visit()
  const progress = p.getByRole('slider',{name:'全书进度'})
  const area = await p.locator('.reader').boundingBox()
  const turn = async side => {
    await p.touchscreen.tap(area.x + area.width * side, area.y + area.height * 0.5)
    await pause()
  }
  const pos = () => p.locator('.reader').evaluate(el=>el.scrollTop)
  const original = await pos()
  const track = await progress.boundingBox()
  await p.mouse.move(track.x + 10, track.y + 12)
  await p.mouse.down()
  await p.mouse.move(track.x + track.width/2, track.y + 12, {steps:6})
  await p.mouse.up()
  assert.match(await p.locator('.preview').innerText(),/第40[0-9]章/)
  await click('取消')
  assert.equal(await pos(),original)
  await progress.fill('6000')
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('.preview').count(),0)
  assert.equal(await pos(),original)
  await progress.fill('5000')
  await click('跳转')
  await pause()
  assert.match(await title(),/第403章/)
  const landed = await pos()
  await p.locator('[data-chapter="402"] .para').first().evaluate(el=>{
    const range=document.createRange()
    range.selectNodeContents(el)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await turn(0.85)
  assert.equal(await pos(),landed)
  await p.evaluate(()=>getSelection().removeAllRanges())
  for (const tag of ['a','button','input']) {
    await p.locator('.reader').evaluate((reader,tag)=>{
      const control = document.createElement(tag)
      if (tag === 'a') control.href='#test'
      control.className='test-control'
      control.style.cssText='position:fixed;right:5%;top:40%;width:60px;height:40px;z-index:10'
      control.onclick=e=>e.preventDefault()
      reader.append(control)
    },tag)
    await p.locator('.test-control').tap()
    await pause()
    assert.equal(await pos(),landed)
    await p.locator('.test-control').evaluate(el=>el.remove())
  }
  await turn(0.85)
  assert(await pos()>landed)
  await turn(0.15)
  assert.equal(await pos(),landed)
  await p.getByRole('button',{name:'后退',exact:true}).tap()
  await pause()
  assert.match(await title(),/第120章/)
  const start = () => click('自动滚动')
  const stopped = () => p.getByRole('button',{name:'自动滚动',exact:true}).waitFor()
  const y = () => p.locator('.reader').evaluate(el=>el.scrollTop)
  await start()
  const initial = await y()
  await p.getByRole('slider',{name:'滚动速度'}).fill('150')
  await pause()
  assert.ok(await y() > initial + 15)
  await p.mouse.wheel(0,10)
  await stopped()
  await start()
  await p.evaluate(()=>window.dispatchEvent(new Event('blur')))
  await stopped()
  await p.evaluate(()=>window.dispatchEvent(new Event('focus')))
  const held = await y()
  await pause()
  assert.equal(await y(),held)
  await start()
  await click('目录')
  await stopped()
  await click('目录')
  await p.locator('[data-chapter="120"]').evaluate(el=>el.parentElement.closest('.reader').scrollTop +=
    el.getBoundingClientRect().top - el.closest('.reader').getBoundingClientRect().top - 90)
  await pause()
  await turn(0.85)
  assert.match(await title(),/第121章/)
  await turn(0.15)
  assert.match(await title(),/第120章/)
  await start()
  await p.waitForFunction(()=>document.querySelector('.chapter-name').textContent.includes('第121章'))
  await click('暂停滚动')
  await p.reload()
  await pause()
  assert.match(await title(), /第800章/)
  await click('回顾')
  assert.match(await p.locator('.recap h3').innerText(),/第 12 段/)
  await click('继续阅读')
  await visit()
  await click('从这里继续读')
  await pause()
  await p.reload()
  await pause()
  assert.match(await title(), /第120章/)
  await progress.fill('5000')
  await click('跳转')
  await pause()
  await turn(0.85)
  const saved = await pos()
  await progress.fill('2500')
  await click('取消')
  await p.reload()
  await pause()
  assert.match(await title(),/第403章/)
  assert(Math.abs(await pos()-saved)<65)
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await file('第一章 长段\n'+'一江春水向东流。'.repeat(650))
  const top = () => p.locator('.reader').evaluate(el=>el.scrollTop)
  await p.locator('.reader').evaluate(el=>el.scrollTop=4500)
  await pause()
  const before = await top()
  await p.reload()
  await pause()
  console.log('回看、切换、刷新通过，长段落刷新前后',before,await top())
  assert(before>4000 && Math.abs(await top()-before)<600)
  const visibleChar = () => p.locator('.reader').evaluate(reader => {
    const top = reader.getBoundingClientRect().top
    const paragraphs = [...reader.querySelectorAll('.para')]
    const el = paragraphs.find(node => node.getBoundingClientRect().bottom > top)
    const prefix = paragraphs.slice(0, paragraphs.indexOf(el)).reduce((n,node)=>n+node.textContent.length,0)
    const range = document.createRange()
    let lo = 0, hi = el.textContent.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      range.setStart(el.firstChild, mid)
      range.setEnd(el.firstChild, mid + 1)
      if (range.getBoundingClientRect().bottom <= top) lo = mid + 1
      else hi = mid
    }
    return prefix + lo
  })
  const anchor = await visibleChar()
  console.log("起始字符", anchor)
  assert(anchor > 500)
  await click('排版')
  await p.getByLabel('仅此书').check()
  await p.locator('.panel input[type=range]').first().fill('28')
  await p.locator('.colors input').first().fill('#ddeeff')
  await p.locator('.colors input').last().fill('#112233')
  await p.getByLabel('预设名称').fill('大字蓝底')
  await click('保存预设')
  await pause()
  assert(Math.abs(await visibleChar()-anchor)<25)
  await click('恢复默认')
  await pause()
  assert(Math.abs(await visibleChar()-anchor)<25)
  await click('大字蓝底')
  await click('收起')
  await pause()
  assert(Math.abs(await visibleChar()-anchor)<25)
  await p.reload()
  await pause()
  assert(Math.abs(await visibleChar()-anchor)<25)
  assert.deepEqual(await p.locator('.para').first().evaluate(el=>[
    getComputedStyle(el).fontSize, getComputedStyle(el).color,
    getComputedStyle(el.closest('.reader')).backgroundColor
  ]), ['28px','rgb(17, 34, 51)','rgb(221, 238, 255)'])
  await click('排版')
  await p.getByLabel('仅此书').uncheck()
  await click('收起')
  await pause()
  assert(Math.abs(await visibleChar()-anchor)<25)
  assert.equal(await p.locator('.para').first().evaluate(el=>getComputedStyle(el).fontSize),'18px')
  await p.setViewportSize({width:1280,height:840})
  await pause()
  assert(await top()>500)
  await p.close()
}

async function benchmark(browser, mb) {
  const p = await pageFor(browser)
  await p.setViewportSize({width:1280,height:840})
  const metrics = await p.evaluate(async size => {
    const chapter = '风过山谷，江水东流。'.repeat(8)+'\n'
    const parts = []
    let bytes = 0
    while(bytes<size*1048576) {
      const block = '第'+(parts.length+1)+'章 行路\n'+chapter.repeat(50)
      parts.push(block)
      bytes += new TextEncoder().encode(block).length
    }
    const dt = new DataTransfer()
    dt.items.add(new File(parts,'合成.txt',{type:'text/plain'}))
    const input = document.querySelector('.file-input')
    input.files=dt.files
    const frame = () => new Promise(resolve=>requestAnimationFrame(resolve))
    let peak = 0
    const sample = () => { peak=Math.max(peak,performance.memory.usedJSHeapSize) }
    const timer=setInterval(sample,10)
    const start=performance.now()
    input.dispatchEvent(new Event('change'))
    while(!document.querySelector('.para')) await frame()
    await frame()
    const ready=performance.now()
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'f'}))
    await frame()
    const open=performance.now()
    const search=document.querySelector('.search input[type=search]')
    search.value='不曾出现'
    search.dispatchEvent(new Event('input'))
    await Promise.resolve()
    document.querySelector('.search input[type=checkbox]').click()
    await new Promise(r=>setTimeout(r,155))
    const cancel=performance.now()
    document.querySelector('[aria-label="关闭搜索"]').click()
    await frame()
    sample()
    clearInterval(timer)
    return [ready-start,open-ready,performance.now()-cancel,peak/1048576].map(Math.round)
  }, mb)
  console.log(mb,'MiB：首屏 / 搜索面板 / 关闭响应 (ms) / 采样 JS 堆 (MiB)',metrics)
  await p.close()
}

;(async()=>{
  const browser=await chromium.launch({channel:'msedge',args:['--enable-precise-memory-info']})
  try {
    if(process.argv.includes('--bench')) for(const size of [10,30,50]) await benchmark(browser,size)
    else await check(browser)
  } finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1})

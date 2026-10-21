import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer as createViteServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const repo = resolve(root, '../..')
const evidence = process.env.SITE_AGENT_EMBED_EVIDENCE_DIR
if (!evidence || !process.env.CHROMIUM_PATH) throw new Error('Set SITE_AGENT_EMBED_EVIDENCE_DIR and CHROMIUM_PATH.')
const where = relative(repo, resolve(evidence))
if (!where || (!where.startsWith('..') && !isAbsolute(where))) throw new Error('Evidence must be outside the worktree.')
await mkdir(evidence, { recursive: true })
const script = await readFile(resolve(root, 'dist/site-agent.js'))
assert.ok(script.every((byte) => byte < 128), 'the drop-in script must render correctly in a legacy host charset')
const id = '82bef2fb-6ce3-425b-8f97-27ad14803ce6'
const refusedId = 'ed27bdf7-f66b-44e3-bd8b-cf3d4a8a3818'
let hostOrigin = ''
let frameOrigin = ''
let bootstraps = 0
let captureResourceRequests = 0
let stalledImageResponse
const frameServer = await createViteServer({ configFile: false, root, appType: 'custom',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false }, logLevel: 'error' })
frameServer.middlewares.use((request, response, next) => {
  const url = new URL(request.url, 'http://fixture.test')
  if (url.pathname === '/api/site-agent/script.js') {
    response.setHeader('content-type', 'text/javascript'); response.end(script); return
  }
  if (url.pathname === '/taint.png') {
    response.setHeader('content-type', 'image/png')
    response.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wl8AAAAASUVORK5CYII=', 'base64'))
    return
  }
  if (url.pathname.endsWith('/bootstrap')) {
    bootstraps += 1
    assert.equal(request.headers.authorization, undefined)
    assert.equal(request.headers.cookie, undefined)
    response.setHeader('access-control-allow-origin', hostOrigin)
    response.setHeader('content-type', 'application/json')
    if (!url.pathname.includes(id) || url.searchParams.get('origin') !== hostOrigin) {
      response.statusCode = 403; response.end('{"error":{"code":"INSTALLATION_REFUSED"}}'); return
    }
    response.end(JSON.stringify({ data: { installationPublicId: id, hostOrigin, frameOrigin,
      framePath: `/site-agent/embed/${id}` } })); return
  }
  if (url.pathname.startsWith('/site-agent/embed/')) {
    response.setHeader('content-type', 'text/html')
    response.setHeader('content-security-policy', `frame-ancestors ${hostOrigin}`)
    response.end('<!doctype html><html lang="en"><title>Protected fixture</title>'
      + '<body style="font:16px system-ui;padding:24px;background:rgb(220,0,200)"><h1>Nessie test frame</h1>'
      + '<p>This synthetic sign-in verifies the page bridge only.</p><button id="authenticate">Continue test sign-in</button>'
      + '<textarea id="chat-draft" data-nessie-site-agent-ignore aria-label="Unsent chat draft"></textarea>'
      + '<p id="state">Waiting for test sign-in</p><script type="module" src="/e2e/embed/frame.ts"></script></body></html>')
    return
  }
  if (url.pathname === '/attacker') {
    response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Other frame</title>'); return
  }
  next()
})
await frameServer.listen()
frameOrigin = `http://127.0.0.1:${frameServer.httpServer.address().port}`
const hostServer = createServer((request, response) => {
  if (request.url.startsWith('/stalled.png')) {
    stalledImageResponse = response
    response.writeHead(200, { 'content-type': 'image/png' })
    return
  }
  if (request.url.startsWith('/capture-resource.png')) {
    captureResourceRequests += 1
    response.setHeader('content-type', 'image/png')
    response.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Wl8AAAAASUVORK5CYII=', 'base64'))
    return
  }
  if (request.url.startsWith('/head')) {
    response.setHeader('content-type', 'text/html')
    response.write(`<!doctype html><html lang="en"><head><title>Head script fixture</title>
      <script async src="${frameOrigin}/api/site-agent/script.js" data-installation="${id}"></script>`)
    setTimeout(() => response.end('</head><body><h1>Body arrived after the async script</h1></body></html>'), 150)
    return
  }
  if (request.url.startsWith('/wrong-origin')) {
    response.setHeader('content-type', 'text/html')
    response.end(`<!doctype html><title>Wrong origin</title><script>parent.postMessage({
      protocol:'nessie.embed.v1',type:'frame_ready',installationId:'${id}'},'${hostOrigin}')</script>`)
    return
  }
  const refused = request.url.includes('refused')
  response.setHeader('content-type', 'text/html')
    response.end(`<!doctype html><html lang="en"><title>External product fixture</title><body style="font:16px system-ui;padding:24px">
    <h1>External product</h1><p>Work with the controls on this page.</p>
    <button id="counter" onclick="this.dataset.count=String(Number(this.dataset.count||0)+1)">Press counter</button>
    <label>Queue<select><option value="inbox">Inbox</option><option value="later">Later</option><option hidden>Hidden option secret</option>
      <option data-nessie-private>Private option secret</option></select></label>
    <input type="password" value="PASSWORD_SENTINEL"><div hidden>HIDDEN_PAGE_SENTINEL</div>
    <div inert>RETAINED_PAGE_SENTINEL</div><div data-nessie-private>PRIVATE_PAGE_SENTINEL</div>
    <div style="height:1400px">Scroll space</div>
    <script>window.originalPush=history.pushState;window.nativeTools=new Map();
      Object.defineProperty(document,'modelContext',{value:{registerTool:async(tool,options)=>{
        nativeTools.set(tool.name,tool);options.signal.addEventListener('abort',()=>nativeTools.delete(tool.name));}}});
    </script><script async src="${frameOrigin}/api/site-agent/script.js" data-installation="${refused ? refusedId : id}"></script>
    </body></html>`)
})
await new Promise((resolve) => hostServer.listen(0, '127.0.0.1', resolve))
hostOrigin = `http://localhost:${hostServer.address().port}`
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(() => {
      window.__portTrace = []
      window.__windowTrace = []
      window.__windowSources = []
      window.__sentSequence = 0
      window.addEventListener('message', (event) => {
        if (event.data?.protocol) {
          window.__windowTrace.push(JSON.stringify(event.data))
          window.__windowSources.push({ origin: event.origin,
            protectedFrame: event.source === window.NessieSiteAgent?.frame?.contentWindow })
        }
      })
      const post = MessagePort.prototype.postMessage
      MessagePort.prototype.postMessage = function (message, ...rest) {
        window.__portTrace.push(JSON.stringify(message))
        window.__sentSequence = Math.max(window.__sentSequence, message.sequence ?? 0)
        return post.call(this, message, ...rest)
      }
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${hostOrigin}/head`)
    await page.waitForFunction(() => window.NessieSiteAgent?.frame)
    await page.evaluate(() => window.NessieSiteAgent.dispose())
    await page.goto(`${hostOrigin}/?token=HOST_URL_SENTINEL`)
    await page.waitForFunction(() => window.NessieSiteAgent?.frame)
    await page.screenshot({ path: resolve(evidence, `launcher-${width}.png`) })
    const loaded = page.waitForEvent('framenavigated', {
      predicate: (candidate) => candidate.url().includes('/site-agent/embed/'),
    })
    await page.evaluate(() => window.NessieSiteAgent.open())
    let frame = await loaded
    assert.ok(frame, 'the built IIFE must create its own protected iframe')
    await frame.getByRole('button', { name: 'Continue test sign-in' }).waitFor()
    assert.equal(await page.evaluate(() => window.__portTrace.some((item) => item.includes('"accepted"'))), false)
    // Same origin, wrong source: another Nessie-origin frame cannot take the actual iframe's port.
    const attackerLoaded = page.waitForEvent('framenavigated', {
      predicate: (candidate) => candidate.url().endsWith('/attacker'),
    })
    await page.evaluate((origin) => {
      const attacker = document.createElement('iframe'); attacker.src = `${origin}/attacker`; attacker.hidden = true
      document.body.append(attacker)
    }, frameOrigin)
    const attacker = await attackerLoaded
    await attacker.evaluate(({ hostOrigin, id }) => parent.postMessage({
      protocol: 'nessie.embed.v1', type: 'frame_ready', installationId: id,
    }, hostOrigin), { hostOrigin, id })
    await page.evaluate((id) => window.postMessage({ protocol: 'nessie.embed.v1', type: 'frame_ready',
      installationId: id }, location.origin), id)
    // Correct WindowProxy, wrong origin: navigating the real frame cannot retain its old authority.
    // Navigate the DOM iframe, then reacquire its current renderer after Chrome retires the old OOPIF target.
    const wrongOriginLoaded = page.waitForEvent('framenavigated', {
      predicate: (candidate) => candidate.url() === `${hostOrigin}/wrong-origin`,
    })
    await page.evaluate((url) => { window.NessieSiteAgent.frame.src = url }, `${hostOrigin}/wrong-origin`)
    frame = await wrongOriginLoaded
    await page.waitForFunction((origin) => window.__windowSources.some((entry) =>
      entry.origin === origin && entry.protectedFrame), hostOrigin)
    assert.equal(await page.evaluate(() => window.__portTrace.length), 0)
    const restored = page.waitForEvent('framenavigated', {
      predicate: (candidate) => candidate.url().includes('/site-agent/embed/'),
    })
    await page.evaluate((url) => { window.NessieSiteAgent.frame.src = url },
      `${frameOrigin}/site-agent/embed/${id}?hostOrigin=${encodeURIComponent(hostOrigin)}`)
    frame = await restored
    await frame.getByRole('button', { name: 'Continue test sign-in' }).waitFor()
    await page.locator('[data-nessie-embed-host]').focus()
    await page.keyboard.press('Tab')
    await frame.waitForFunction(() => document.activeElement?.id === 'authenticate')
    await page.keyboard.press('Enter')
    await frame.waitForFunction(() => window.__embedFixture?.connected === true)
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.ready), true)
    await frame.locator('#chat-draft').fill('Unsent draft stays in the existing frame')
    await frame.locator('#chat-draft').focus()
    await page.evaluate(() => window.scrollTo(0, 1200))
    const snapshot = await frame.evaluate(async () => {
      const f = window.__embedFixture; f.last = await f.transport.inspect(); return f.last
    })
    assert.equal(snapshot.status, 'observed')
    for (const forbidden of ['PASSWORD_SENTINEL', 'HIDDEN_PAGE_SENTINEL', 'RETAINED_PAGE_SENTINEL',
      'PRIVATE_PAGE_SENTINEL', 'Hidden option secret', 'Private option secret', 'HOST_URL_SENTINEL']) {
      assert.ok(!JSON.stringify(snapshot).includes(forbidden), forbidden)
    }
    await page.evaluate(() => {
      window.scrollTo(0, 0)
      window.__screenshotFrame = window.NessieSiteAgent.frame
      const marker = document.createElement('div'); marker.id = 'screenshot-marker'
      marker.style.cssText = 'position:fixed;right:24px;bottom:24px;width:32px;height:32px;background:rgb(20,210,70);z-index:0'
      const markerStyle = document.createElement('style')
      markerStyle.id = 'screenshot-marker-style'
      markerStyle.textContent = '#screenshot-marker::before{content:"";display:block;position:absolute;left:0;top:0;width:8px;height:8px;background:rgb(0,30,240)}'
      const card = document.createElement('input'); card.id = 'private-card'
      card.autocomplete = 'cc-number'
      card.style.cssText = 'position:fixed;right:0;top:0;width:40px;height:24px;background:rgb(240,20,20)'
      const credential = document.createElement('input'); credential.id = 'credential'
      credential.value = 'SECRET'
      credential.style.cssText = 'position:fixed;right:0;top:40px;width:80px;height:24px;background:rgb(240,20,20);color:#000'
      const editor = document.createElement('div'); editor.id = 'visible-editor-work'; editor.contentEditable = 'true'
      editor.textContent = 'Work note'; editor.style.cssText = 'position:fixed;left:150px;top:100px;width:110px;height:28px;background:rgb(0,210,120);color:#000'
      const privateEditor = document.createElement('div'); privateEditor.id = 'private-editor-work'
      privateEditor.contentEditable = 'true'; privateEditor.dataset.nessiePrivate = 'true'; privateEditor.textContent = 'PRIVATE NOTE'
      privateEditor.style.cssText = 'position:fixed;left:280px;top:100px;width:35px;height:28px;background:rgb(240,20,20)'
      const asset = document.createElement('img'); asset.id = 'same-origin-capture-asset'
      asset.src = '/capture-resource.png'; asset.style.cssText = 'position:fixed;left:300px;top:120px;width:12px;height:12px'
      const canvas = document.createElement('canvas'); canvas.id = 'clean-canvas'; canvas.width = 20; canvas.height = 20
      canvas.style.cssText = 'position:fixed;left:200px;top:160px;width:20px;height:20px'
      const canvasContext = canvas.getContext('2d'); canvasContext.fillStyle = 'rgb(245,170,10)'
      canvasContext.fillRect(0, 0, 20, 20)
      document.body.append(marker, card, credential, markerStyle, asset, canvas, editor, privateEditor)
    })
    await page.waitForFunction(() => document.getElementById('same-origin-capture-asset')?.complete === true)
    const resourceRequestsBeforeCapture = captureResourceRequests
    const captured = await frame.evaluate(async () => {
      const result = await window.__embedFixture.transport.execute('page_screenshot', {})
      if (result.status !== 'observed') return { result }
      const image = new Image()
      image.src = result.value.dataUrl
      await image.decode()
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0)
      const marker = [...context.getImageData(image.width - 40, image.height - 40, 1, 1).data]
      const pseudo = [...context.getImageData(image.width - 52, image.height - 52, 1, 1).data]
      const privateField = [...context.getImageData(image.width - 10, 10, 1, 1).data]
      const credentialField = [...context.getImageData(image.width - 10, 52, 1, 1).data]
      const valuePixels = context.getImageData(image.width - 80, 40, 72, 24).data
      let visibleValuePixels = 0
      for (let index = 0; index < valuePixels.length; index += 4) {
        if (valuePixels[index] < 100 && valuePixels[index + 1] < 100 && valuePixels[index + 2] < 100) {
          visibleValuePixels += 1
        }
      }
      const assistant = [...context.getImageData(image.width - 100, image.height - 100, 1, 1).data]
      const cleanCanvas = [...context.getImageData(205, 165, 1, 1).data]
      const editorBackground = [...context.getImageData(155, 105, 1, 1).data]
      const privateEditorPixel = [...context.getImageData(285, 105, 1, 1).data]
      const headingPixels = context.getImageData(20, 10, Math.min(280, image.width - 20), 100).data
      let lightBackgroundPixels = 0
      let darkHeadingPixels = 0
      for (let index = 0; index < headingPixels.length; index += 4) {
        if (headingPixels[index] > 225 && headingPixels[index + 1] > 225 && headingPixels[index + 2] > 225) {
          lightBackgroundPixels += 1
        }
        if (headingPixels[index] < 70 && headingPixels[index + 1] < 70 && headingPixels[index + 2] < 70) {
          darkHeadingPixels += 1
        }
      }
      return { result: { status: result.status, value: { mime: result.value.mime,
        width: result.value.width, height: result.value.height, bytes: result.value.dataUrl.length } },
        dataUrl: result.value.dataUrl, marker, pseudo, privateField, credentialField, visibleValuePixels, assistant,
        cleanCanvas, editorBackground, privateEditorPixel, lightBackgroundPixels, darkHeadingPixels }
    })
    assert.equal(captured.result.status, 'observed', 'the current page must return a real rendered image')
    assert.equal(captureResourceRequests, resourceRequestsBeforeCapture,
      'serializing the capture must not refetch page image URLs')
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.frame === window.__screenshotFrame), true,
      'capture preserves the existing assistant iframe')
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'capture preserves the current page scroll')
    assert.equal(await frame.evaluate(() => document.activeElement?.id), 'chat-draft',
      'capture restores focus to the existing draft field')
    assert.equal(await frame.locator('#chat-draft').inputValue(), 'Unsent draft stays in the existing frame',
      'capture preserves the unsent chat draft')
    assert.deepEqual(captured.marker.slice(0, 3).map((channel) => channel > 160), [false, true, false],
      'the chat shell covers this marker on screen, so its pixels prove the capture uncovered the page')
    assert.ok(captured.pseudo[2] > 120 && captured.pseudo[0] < 100 && captured.pseudo[1] < 120,
      'visible CSS pseudo-elements are rendered')
    assert.ok(captured.privateField[0] < 200 || captured.privateField[1] > 100,
      'a visible credit-card field is omitted from the captured image')
    assert.ok(captured.credentialField[0] > 180 && captured.credentialField[1] < 100,
      'ordinary form values retain their visible field')
    assert.ok(captured.visibleValuePixels > 3, 'ordinary visible work remains in the screenshot')
    assert.ok(captured.cleanCanvas[0] > 180 && captured.cleanCanvas[1] > 110 && captured.cleanCanvas[2] < 80,
      'an origin-clean canvas is captured from its already-rendered pixels')
    assert.ok(captured.lightBackgroundPixels > 500 && captured.darkHeadingPixels > 30,
      'the JPEG keeps the page heading readable against the resolved white viewport background')
    assert.ok(captured.editorBackground[1] > 150 && captured.editorBackground[0] < 80,
      'ordinary visible contenteditable work remains in the browser-local screenshot')
    assert.ok(captured.privateEditorPixel[0] < 200 || captured.privateEditorPixel[1] > 100,
      'explicitly private contenteditable work stays out of the screenshot')
    assert.ok(!(captured.assistant[0] > 170 && captured.assistant[2] > 140 && captured.assistant[1] < 100),
      'the protected assistant iframe is not part of the host-page screenshot')
    assert.equal(captured.result.value.width, width)
    assert.equal(captured.result.value.height, 900)
    assert.ok(captured.result.value.bytes <= 65_600, 'the JPEG must fit the bounded MessageChannel envelope')
    await writeFile(resolve(evidence, `captured-page-${width}.jpg`),
      Buffer.from(captured.dataUrl.slice('data:image/jpeg;base64,'.length), 'base64'))
    await page.evaluate(() => {
      const dialog = document.createElement('div'); dialog.setAttribute('role', 'dialog'); dialog.id = 'screenshot-dialog'
      dialog.style.cssText = 'position:fixed;left:123px;top:150px;width:180px;height:50px;background:rgb(0,100,240);z-index:2147482000'
      document.body.append(dialog)
    })
    const dialogCapture = await frame.evaluate(async () => {
      const result = await window.__embedFixture.transport.execute('page_screenshot', {})
      if (result.status !== 'observed') return { status: result.status }
      const image = new Image(); image.src = result.value.dataUrl; await image.decode()
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0)
      return { status: result.status, color: [...context.getImageData(130, 160, 1, 1).data] }
    })
    assert.equal(dialogCapture.status, 'observed')
    assert.ok(dialogCapture.color[2] > 150 && dialogCapture.color[0] < 100,
      'a non-body foreground root retains its viewport position')
    await page.evaluate(() => document.getElementById('screenshot-dialog')?.remove())
    await page.evaluate(() => {
      const image = document.createElement('img')
      image.id = 'stalled-image'; image.src = '/stalled.png'
      image.style.cssText = 'position:fixed;left:4px;top:4px;width:20px;height:20px'
      document.body.append(image)
    })
    await page.waitForRequest((request) => request.url().includes('/stalled.png'))
    const drawerVisibility = await page.locator('[data-nessie-assistant-panel]').evaluate((element) => element.style.visibility)
    const cancelled = await frame.evaluate(async () => {
      const controller = new AbortController()
      const pending = window.__embedFixture.transport.execute('page_screenshot', {}, controller.signal)
      await new Promise((resolve) => setTimeout(resolve, 50))
      controller.abort()
      return pending
    })
    assert.equal(cancelled.error, 'cancelled')
    assert.equal(await page.locator('[data-nessie-assistant-panel]').evaluate((element) => element.style.visibility),
      drawerVisibility, 'cancelling a stalled image restores the chat drawer')
    stalledImageResponse?.end()
    stalledImageResponse = undefined
    await page.evaluate(() => document.getElementById('stalled-image')?.remove())
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.frame === window.__screenshotFrame), true,
      'cancelled capture preserves the assistant iframe')
    assert.equal(await frame.evaluate(() => document.activeElement?.id), 'chat-draft',
      'cancelled capture restores focus')
    assert.equal(await frame.locator('#chat-draft').inputValue(), 'Unsent draft stays in the existing frame')
    assert.equal(await page.evaluate(() => window.scrollY), 0)
    await page.evaluate((origin) => {
      const image = document.createElement('img')
      image.id = 'taint-image'; image.src = `${origin}/taint.png`
      image.onload = () => {
        const canvas = document.createElement('canvas'); canvas.id = 'tainted-canvas'
        canvas.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px'
        canvas.getContext('2d').drawImage(image, 0, 0)
        document.body.append(canvas)
        image.remove()
      }
      document.body.append(image)
    }, frameOrigin)
    await page.waitForSelector('#tainted-canvas')
    const unsupportedScreenshot = await frame.evaluate(() =>
      window.__embedFixture.transport.execute('page_screenshot', {}))
    assert.deepEqual(unsupportedScreenshot, { status: 'unsupported', error: 'screenshot_unsupported_content' })
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.frame === window.__screenshotFrame), true,
      'failed capture preserves the assistant iframe')
    assert.equal(await frame.evaluate(() => document.activeElement?.id), 'chat-draft',
      'failed capture restores focus')
    assert.equal(await frame.locator('#chat-draft').inputValue(), 'Unsent draft stays in the existing frame')
    await page.evaluate(() => {
      const host = document.createElement('div'); host.id = 'open-shadow-host'
      host.style.cssText = 'position:fixed;left:20px;top:20px;width:100px;height:40px'
      host.attachShadow({ mode: 'open' }).innerHTML = '<span>OPEN_SHADOW_SENTINEL</span>'
      document.body.append(host)
    })
    const openShadow = await frame.evaluate(() => window.__embedFixture.transport.execute('page_screenshot', {}))
    assert.deepEqual(openShadow, { status: 'unsupported', error: 'screenshot_unsupported_content' },
      'visible open shadow content fails closed instead of disappearing from the image')
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.frame === window.__screenshotFrame), true,
      'unsupported shadow content preserves the assistant iframe')
    assert.equal(await frame.evaluate(() => document.activeElement?.id), 'chat-draft',
      'unsupported shadow content restores focus')
    await page.evaluate(() => document.getElementById('open-shadow-host')?.remove())
    await page.evaluate(() => {
      document.querySelectorAll('canvas').forEach((canvas) => canvas.remove())
      document.getElementById('taint-image')?.remove()
      document.getElementById('clean-canvas')?.remove()
      document.getElementById('visible-editor-work')?.remove()
      document.getElementById('private-editor-work')?.remove()
      document.getElementById('screenshot-marker')?.remove()
      document.getElementById('private-card')?.remove()
      document.getElementById('credential')?.remove()
      document.getElementById('screenshot-marker-style')?.remove()
    })
    await page.evaluate(() => {
      const cover = document.createElement('div'); cover.id = 'cover'
      cover.style.cssText = 'position:fixed;inset:0;z-index:2147483640;background:#fff8'
      document.body.append(cover)
    })
    const blocked = await frame.evaluate(async () => {
      const f = window.__embedFixture
      f.last = await f.transport.inspect()
      const controls = f.last.value.controls
      const button = controls.find((item) => item.name === 'Press counter')
      const select = controls.find((item) => item.name === 'Queue')
      return [await f.transport.execute('page_click', { ref: button.ref }),
        await f.transport.execute('page_select', { ref: select.ref, value: 'later' })]
    })
    assert.ok(blocked.every((result) => result.status === 'failed' && result.error === 'covered'))
    assert.equal(await page.locator('select').inputValue(), 'inbox')
    await page.evaluate(() => { document.getElementById('cover').remove(); window.scrollTo(0, 1200) })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await frame.evaluate(async () => {
      const f = window.__embedFixture; f.last = await f.transport.inspect()
    })
    const clicked = await frame.evaluate(async () => {
      const f = window.__embedFixture
      const control = f.last.value.controls.find((item) => item.name === 'Press counter')
      return f.transport.execute('page_click', { ref: control.ref })
    })
    assert.equal(clicked.status, 'dispatched', JSON.stringify(clicked))
    assert.equal(await page.locator('#counter').getAttribute('data-count'), '1')
    const unavailableHelp = await frame.evaluate(() => window.__embedFixture.transport.execute('help_show', { mode: 'help' }))
    assert.deepEqual(unavailableHelp, { status: 'unsupported', error: 'help_unavailable' })
    await frame.evaluate(() => { window.__conversationSentinel = 'EPHEMERAL_CONVERSATION_SENTINEL' })
    await page.locator('[data-nessie-embed-host]').focus()
    await page.keyboard.press('Tab')
    await frame.waitForFunction(() => document.activeElement?.id === 'authenticate')
    await page.keyboard.press('Escape')
    assert.ok(await frame.evaluate(() => window.__portTrace.some((item) => JSON.parse(item).type === 'dismiss')),
      'Escape inside the protected frame must send its typed dismissal')
    // Hidden iframe animation frames pause; poll the actual channel state with the browser's timer queue.
    await frame.waitForFunction(() => !window.__embedFixture.transport.isVisible(), undefined, { polling: 50 })
    const hiddenDismiss = await frame.evaluate(() => {
      const before = window.__portTrace.length
      window.__embedFixture.transport.dismiss()
      return { before, after: window.__portTrace.length }
    })
    assert.equal(hiddenDismiss.after, hiddenDismiss.before, 'a hidden frame cannot send dismissal')
    const hiddenAction = await frame.evaluate(() =>
      window.__embedFixture.transport.execute('page_click', { ref: 'stale-ref' }))
    assert.deepEqual(hiddenAction, { status: 'failed', error: 'frame_hidden' })
    assert.equal(await page.locator('#counter').getAttribute('data-count'), '1')
    // Escape restores the default launcher's focus; Enter must reopen the same protected document.
    await page.keyboard.press('Enter')
    await frame.waitForFunction(() => window.__embedFixture.transport.isVisible())
    assert.equal(await frame.evaluate(() => window.__conversationSentinel), 'EPHEMERAL_CONVERSATION_SENTINEL')
    assert.equal(await frame.evaluate(() => sessionStorage.getItem('fixture-auth')), 'FRAME_ONLY_AUTH_SENTINEL')
    const beforeDialog = await frame.evaluate(() => window.__embedFixture.transport.getPage().epoch)
    await page.evaluate(() => {
      const dialog = document.createElement('dialog'); dialog.id = 'native-dialog'
      dialog.innerHTML = '<p>NATIVE_DIALOG_ONLY</p><button>Native dialog action</button>'
      document.body.append(dialog); dialog.showModal()
    })
    await frame.waitForFunction((old) => window.__embedFixture.transport.getPage().epoch !== old, beforeDialog)
    const dialogSnapshot = await frame.evaluate(() => window.__embedFixture.transport.inspect())
    assert.ok(JSON.stringify(dialogSnapshot).includes('NATIVE_DIALOG_ONLY'))
    assert.ok(!JSON.stringify(dialogSnapshot).includes('Press counter'), 'native dialogs hide the covered route')
    await page.evaluate(() => { document.getElementById('native-dialog').close() })
    const afterDialog = await frame.evaluate(() => window.__embedFixture.transport.getPage().epoch)
    await page.evaluate(() => {
      const popover = document.createElement('div'); popover.id = 'native-popover'; popover.popover = 'manual'
      popover.innerHTML = '<p>NATIVE_POPOVER_ONLY</p><button>Popover action</button>'
      document.body.append(popover); popover.showPopover()
    })
    await frame.waitForFunction((old) => window.__embedFixture.transport.getPage().epoch !== old, afterDialog)
    const popoverSnapshot = await frame.evaluate(() => window.__embedFixture.transport.inspect())
    assert.ok(JSON.stringify(popoverSnapshot).includes('NATIVE_POPOVER_ONLY'))
    assert.ok(!JSON.stringify(popoverSnapshot).includes('Press counter'), 'native popovers hide the covered route')
    await page.evaluate(() => { document.getElementById('native-popover').hidePopover() })
    const oldEpoch = await frame.evaluate(() => window.__embedFixture.transport.getPage().epoch)
    await page.evaluate(() => history.pushState({}, '', '/record/PRIVATE_RECORD_SENTINEL'))
    await frame.waitForFunction((old) => window.__embedFixture.transport.getPage().epoch !== old, oldEpoch)
    const staleDismissProbe = await frame.evaluate((old) => {
      const f = window.__embedFixture
      f.port.postMessage({ protocol: 'nessie.embed.v1', channelId: f.header.channelId,
        instanceId: f.header.instanceId, epoch: old, sequence: ++window.__sentSequence, type: 'dismiss' })
      const requestId = crypto.randomUUID()
      f.port.postMessage({ protocol: 'nessie.embed.v1', channelId: f.header.channelId,
        instanceId: f.header.instanceId, epoch: f.header.epoch, sequence: ++window.__sentSequence,
        type: 'inspect', requestId })
      return requestId
    }, oldEpoch)
    await frame.waitForFunction((id) => window.__embedFixture.incoming.some((message) =>
      message.type === 'result' && message.requestId === id && message.result.status === 'observed'), staleDismissProbe)
    assert.equal(await frame.evaluate(() => window.__embedFixture.transport.isVisible()), true,
      'an old page cannot dismiss the current widget')
    await frame.evaluate((old) => {
      const f = window.__embedFixture
      f.port.postMessage({ protocol: 'nessie.embed.v1', channelId: f.header.channelId,
        instanceId: f.header.instanceId, epoch: old, sequence: ++window.__sentSequence,
        type: 'execute', requestId: crypto.randomUUID(), name: 'page_click', args: { ref: 'old-ref' } })
    }, oldEpoch)
    await frame.waitForFunction(() => window.__embedFixture.incoming.some((message) =>
      message.type === 'result' && message.result.error === 'stale_page'))
    assert.equal(await page.locator('#counter').getAttribute('data-count'), '1')
    const hostTrace = await page.evaluate(() => [...window.__portTrace, ...window.__windowTrace].join('\n'))
    const frameTrace = await frame.evaluate(() => [...window.__portTrace, ...window.__windowTrace].join('\n'))
    assert.ok(!hostTrace.includes('FRAME_ONLY_AUTH_SENTINEL') && !frameTrace.includes('FRAME_ONLY_AUTH_SENTINEL'))
    assert.ok(!hostTrace.includes('PRIVATE_RECORD_SENTINEL') && !frameTrace.includes('PRIVATE_RECORD_SENTINEL'))
    assert.equal(await page.evaluate(() => sessionStorage.getItem('fixture-auth')), null)
    assert.equal(await frame.evaluate(() => sessionStorage.getItem('fixture-auth')), 'FRAME_ONLY_AUTH_SENTINEL')
    await page.screenshot({ path: resolve(evidence, `connected-${width}.png`) })
    await frame.evaluate(() => {
      const f = window.__embedFixture
      f.port.postMessage({ ...f.header, protocol: 'wrong', type: 'inspect',
        requestId: crypto.randomUUID(), sequence: ++window.__sentSequence })
    })
    await frame.waitForFunction(() => window.__embedFixture.incoming.some((message) => message.type === 'closed'))
    const closedDismiss = await frame.evaluate(() => {
      const before = window.__portTrace.length
      window.__embedFixture.transport.dismiss()
      return { before, after: window.__portTrace.length }
    })
    assert.equal(closedDismiss.after, closedDismiss.before, 'a retired frame cannot send dismissal')
    await frame.evaluate(() => {
      const f = window.__embedFixture
      f.port.postMessage({ protocol: 'nessie.embed.v1', channelId: f.header.channelId,
        instanceId: f.header.instanceId, epoch: f.header.epoch, sequence: ++window.__sentSequence,
        type: 'execute', requestId: crypto.randomUUID(), name: 'page_click', args: { ref: 'old-ref' } })
    })
    assert.equal(await page.locator('#counter').getAttribute('data-count'), '1')
    await page.evaluate(() => window.NessieSiteAgent.close())
    const reopened = page.waitForEvent('framenavigated', {
      predicate: (candidate) => candidate.url().includes('/site-agent/embed/'),
    })
    await page.evaluate(() => window.NessieSiteAgent.open())
    frame = await reopened
    await frame.getByRole('button', { name: 'Continue test sign-in' }).click()
    await frame.waitForFunction(() => window.__embedFixture?.connected === true)
    await frame.evaluate(async () => {
      const f = window.__embedFixture; f.last = await f.transport.inspect()
      const target = f.last.value.controls.find((item) => item.name === 'Press counter')
      await f.transport.execute('page_click', { ref: target.ref })
      const sent = window.__portTrace.map((item) => JSON.parse(item)).findLast((item) => item.type === 'execute')
      f.port.postMessage(sent)
    })
    await frame.waitForFunction(() => window.__embedFixture.incoming.some((message) => message.type === 'closed'))
    assert.equal(await page.locator('#counter').getAttribute('data-count'), '2', 'replayed actions must not dispatch twice')
    await page.evaluate(() => window.NessieSiteAgent.close())
    assert.equal(await page.locator('#counter').getAttribute('data-count'), '2')
    await page.evaluate(() => window.NessieSiteAgent.dispose())
    assert.equal(await page.locator('[data-nessie-embed-host]').count(), 0)
    assert.equal(await page.evaluate(() => nativeTools.size), 0)
    assert.equal(await page.evaluate(() => history.pushState === window.originalPush), true)
    assert.deepEqual(errors, [])
    await page.goto(`${hostOrigin}/refused`)
    await page.waitForFunction(() => window.NessieSiteAgent)
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.ready), false)
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.frame), null)
    await context.close()
  }
  assert.ok(bootstraps >= 4)
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ sourceSha, browser: browser.version(),
    widths: [1280, 390], standaloneBuiltIife: true, origins: 2,
    note: 'Real MessageChannel and synthetic host/auth controls; no live sign-in, model inference, or billing.' }, null, 2))
  console.log('Built standalone SDK: two origins, real ports, current-page actions, fences, privacy and disposal passed.')
} finally {
  stalledImageResponse?.end()
  await browser?.close()
  await frameServer.close()
  await new Promise((resolve) => hostServer.close(resolve))
}

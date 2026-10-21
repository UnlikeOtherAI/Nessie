import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export async function runScreenshotJourney({ page, frame, width, evidence, frameOrigin,
  getCaptureResourceRequests }) {
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    window.__screenshotFrame = window.NessieSiteAgent.frame
    const marker = document.createElement('div'); marker.id = 'screenshot-marker'
    marker.style.cssText = 'position:fixed;right:24px;bottom:24px;width:32px;height:32px;'
      + 'background:rgb(20,210,70);z-index:0'
    const markerStyle = document.createElement('style')
    markerStyle.id = 'screenshot-marker-style'
    markerStyle.textContent = '#screenshot-marker::before{content:"";display:block;position:absolute;'
      + 'left:0;top:0;width:8px;height:8px;background:rgb(0,30,240)}'
    const card = document.createElement('input'); card.id = 'private-card'
    card.autocomplete = 'cc-number'
    card.style.cssText = 'position:fixed;right:0;top:0;width:40px;height:24px;background:rgb(240,20,20)'
    const credential = document.createElement('input'); credential.id = 'credential'
    credential.value = 'SECRET'
    credential.style.cssText = 'position:fixed;right:0;top:40px;width:80px;height:24px;'
      + 'background:rgb(240,20,20);color:#000'
    const editor = document.createElement('div'); editor.id = 'visible-editor-work'; editor.contentEditable = 'true'
    editor.textContent = 'Work note'
    editor.style.cssText = 'position:fixed;left:150px;top:100px;width:110px;height:28px;'
      + 'background:rgb(0,210,120);color:#000'
    const privateEditor = document.createElement('div'); privateEditor.id = 'private-editor-work'
    privateEditor.contentEditable = 'true'; privateEditor.dataset.nessiePrivate = 'true'
    privateEditor.textContent = 'PRIVATE NOTE'
    privateEditor.style.cssText = 'position:fixed;left:280px;top:100px;width:35px;height:28px;'
      + 'background:rgb(240,20,20)'
    const asset = document.createElement('img'); asset.id = 'same-origin-capture-asset'
    asset.src = '/capture-resource.png'
    asset.style.cssText = 'position:fixed;left:300px;top:120px;width:12px;height:12px'
    const canvas = document.createElement('canvas'); canvas.id = 'clean-canvas'; canvas.width = 20; canvas.height = 20
    canvas.style.cssText = 'position:fixed;left:200px;top:160px;width:20px;height:20px'
    const canvasContext = canvas.getContext('2d'); canvasContext.fillStyle = 'rgb(245,170,10)'
    canvasContext.fillRect(0, 0, 20, 20)
    document.body.append(marker, card, credential, markerStyle, asset, canvas, editor, privateEditor)
  })
  await page.waitForFunction(() => document.getElementById('same-origin-capture-asset')?.complete === true)
  const resourceRequestsBeforeCapture = getCaptureResourceRequests()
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
  assert.equal(getCaptureResourceRequests(), resourceRequestsBeforeCapture,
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
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog'); dialog.id = 'screenshot-dialog'
    dialog.style.cssText = 'position:fixed;left:123px;top:150px;width:180px;height:50px;'
      + 'background:rgb(0,100,240);z-index:2147482000'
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
  let releaseStalledRequest
  await page.route('**/stalled.png', async (route) => {
    await new Promise((resolve) => { releaseStalledRequest = resolve })
    await route.abort().catch(() => {})
  })
  const stalledRequest = page.waitForRequest((request) => request.url().includes('/stalled.png'))
  await page.evaluate(() => {
    const image = document.createElement('img')
    image.id = 'stalled-image'; image.src = '/stalled.png'
    image.style.cssText = 'position:fixed;left:4px;top:4px;width:20px;height:20px'
    document.body.append(image)
  })
  await stalledRequest
  const drawerVisibility = await page.locator('[data-nessie-assistant-panel]')
    .evaluate((element) => element.style.visibility)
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
  releaseStalledRequest?.()
  await page.unroute('**/stalled.png')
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

}

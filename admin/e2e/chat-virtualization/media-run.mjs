import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const scroll = (page, end) => page.locator('[data-virtual-transcript]').evaluate((node, latest) => {
  let owner = node.parentElement
  while (owner && !/(auto|scroll)/.test(getComputedStyle(owner).overflowY)) owner = owner.parentElement
  owner.scrollTop = latest ? owner.scrollHeight : 0
}, end)
const frames = (page) => page.evaluate(async () => {
  for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
})
const sampleVideo = async (page) => Buffer.from(await page.evaluate(async () => {
  const canvas = document.createElement('canvas'); canvas.width = 80; canvas.height = 60
  const context = canvas.getContext('2d'); context.fillRect(0, 0, 80, 60)
  const stream = canvas.captureStream(10)
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
  const chunks = []
  recorder.ondataavailable = (event) => chunks.push(event.data)
  const stopped = new Promise((resolve) => { recorder.onstop = resolve })
  recorder.start()
  let shade = 0
  const drawing = setInterval(() => {
    context.fillStyle = `rgb(${shade++ % 255}, 20, 40)`
    context.fillRect(0, 0, 80, 60)
  }, 100)
  await new Promise((resolve) => setTimeout(resolve, 2000))
  clearInterval(drawing)
  recorder.stop(); await stopped; stream.getTracks().forEach((track) => track.stop())
  return [...new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())]
}))

export const runMedia = async (browser) => {
  for (const width of [1280, 390]) {
    for (const count of [39, 1000]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } })
    page.setDefaultTimeout(30_000)
    await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
    let held
    await page.route('**/api/virtualization/video*', (route) => { held = route })
    await page.goto(`${ADMIN_URL}/e2e/chat-virtualization/adapters.html?mode=media&count=${count}`,
      { waitUntil: 'domcontentloaded', timeout: 180_000 })
    console.log(`media opened ${width}px ${count} messages`)
    const play = page.getByTestId('comms-attachment-video')
    await play.waitFor({ timeout: 180_000 })
    const bytes = await sampleVideo(page)
    await play.click()
    await play.evaluate((node) => node.blur())
    await page.waitForFunction(() => document.querySelector('[data-testid="comms-attachment-video"]')?.disabled)
    await scroll(page, false); await frames(page)
    assert.equal(await play.count(), 1, 'requested playback survives scrolling before bytes arrive')
    if (count === 39) {
      const requested = await play.elementHandle()
      await page.evaluate(() => window.__adapterFixture.append()); await frames(page)
      assert.equal(await play.evaluate((node, original) => node === original, requested), true,
        'requested playback keeps the same control while enabling windowing')
    }
    await held.fulfill({ body: bytes, contentType: 'video/webm' }); held = null
    const video = page.locator('video')
    await video.waitFor()
    await video.evaluate((node) => { node.loop = true })
    await page.waitForFunction(() => { const node = document.querySelector('video'); return node && !node.paused })
    await frames(page)
    assert.equal(await video.evaluate((node) => !node.paused), true, 'real video plays outside the visible range')
    assert.equal(await video.count(), 1, 'source-ready handoff retains the video')
    if (count === 39) {
      const original = await video.elementHandle()
      await page.evaluate(() => window.__adapterFixture.trim(39)); await frames(page)
      assert.equal(await video.evaluate((node, previous) => node === previous && !node.paused, original), true)
      await page.evaluate(() => window.__adapterFixture.append()); await frames(page)
      assert.equal(await video.evaluate((node, previous) => node === previous && !node.paused, original), true,
        'playing media keeps its exact element through both threshold directions')
    }
    await video.evaluate((node) => node.pause())
    await page.waitForFunction(() => !document.querySelector('video'))
    assert.ok(await page.locator('[data-transcript-index]').count() < 60, 'pause releases offscreen retention')
    await scroll(page, true); await frames(page)
    await page.getByTestId('comms-attachment-video').click()
    await page.waitForFunction(() => { const node = document.querySelector('video'); return node && !node.paused })
    await page.locator('video').evaluate((node) => { node.loop = true; node.blur() })
    await scroll(page, false); await frames(page)
    assert.equal(await page.locator('video').count(), 1, 'cached-source playback remains mounted')
    await page.evaluate(() => window.__adapterFixture.media(false))
    await frames(page)
    await page.evaluate(() => window.__adapterFixture.media(true, '/api/virtualization/video-fail'))
    await frames(page)
    assert.equal(await page.locator('video').count(), 0, 'removed playback releases its element')
    assert.equal(await page.getByTestId('comms-attachment-video').count(), 0, 'idle restored row is evicted')
    await scroll(page, true); await frames(page)
    await page.getByTestId('comms-attachment-video').click()
    await page.getByTestId('comms-attachment-video').evaluate((node) => node.blur())
    await scroll(page, false); await frames(page)
    assert.equal(await page.getByTestId('comms-attachment-video').count(), 1)
    await held.fulfill({ status: 503, body: '' }); held = null
    await page.waitForFunction(() => !document.querySelector('[data-testid="comms-attachment-video"]'))
    assert.ok(await page.locator('[data-transcript-index]').count() < 60, 'failed request releases idle retention')
    await page.close()
    console.log(`media PASS ${width}px ${count} messages: slow source, playback, pause, removal and failure`)
    }
  }
}

import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const baseline = process.env.AUDIO_PREVIEW_BASELINE === '1'
const evidence = process.env.AUDIO_PREVIEW_EVIDENCE_DIR
const browser = await launchBrowser()
const mediaFilename = `audio-fixture-${randomUUID()}.wav`
const videoFilename = `video-fixture-${randomUUID()}.webm`
const videoPath = fileURLToPath(new URL(videoFilename, import.meta.url))
const mediaPath = fileURLToPath(new URL(mediaFilename, import.meta.url))
const wav = Buffer.alloc(44 + 8000 * 2 * 20)
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
try {
  await writeFile(mediaPath, wav)
  const recorderPage = await browser.newPage()
  const video = await recorderPage.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160; canvas.height = 90
    const drawing = canvas.getContext('2d')
    drawing.fillStyle = '#305070'; drawing.fillRect(0, 0, 160, 90)
    const stream = canvas.captureStream(20)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
    const chunks = []
    recorder.ondataavailable = event => chunks.push(event.data)
    const done = new Promise(resolve => { recorder.onstop = resolve })
    recorder.start()
    const paint = setInterval(() => drawing.fillRect(0, 0, 160, 90), 50)
    await new Promise(resolve => setTimeout(resolve, 600))
    clearInterval(paint)
    recorder.stop(); await done
    stream.getTracks().forEach(track => track.stop())
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
  })
  await recorderPage.close()
  await writeFile(videoPath, Buffer.from(video))
  if (evidence) await mkdir(evidence, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, acceptDownloads: true })
    let state = 'audio'
    let renewalReads = 0
    await context.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      if (/\/knowledge\/spaces\/[^/]+$/.test(path)) return route.fulfill({ json: { data: null } })
      if (path.endsWith('/download') || /\/api\/attachments\/10000000-0000-4000-8000-00000000000[67]$/.test(path)) {
        assert.equal(route.request().headers().authorization, 'Bearer attachment-viewer-fixture')
        if (state === 'failed') return route.fulfill({ status: 503 })
        return route.fulfill({ status: 302, headers: { location: `${ADMIN_URL}/e2e/attachment-viewer/${state === 'video' ? videoFilename : mediaFilename}` } })
      }
      if (path.endsWith('/contents')) return route.fulfill({ status: 415,
        json: { error: { code: 'DOCUMENT_PREVIEW_UNSUPPORTED', message: 'Unsupported' } } })
      return route.fulfill({ json: { data: [] } })
    })
    await context.route(`**/${mediaFilename}`, async route => {
      if (route.request().headers().range === 'bytes=0-0') return route.fulfill({ status: 206,
        headers: { 'content-type': 'audio/wav', 'content-range': `bytes 0-0/${wav.length}` }, body: wav.subarray(0, 1) })
      if (state === 'renew' && ++renewalReads === 1) return route.fulfill({ status: 403 })
      return route.fulfill({ contentType: 'audio/wav', body: state === 'corrupt' ? Buffer.from('invalid') : wav })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    const open = async name => {
      await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?documents=1&filename=${name}`)
    }
    const shot = async name => {
      await page.waitForTimeout(400)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (evidence) await page.screenshot({ path: resolve(evidence, `${baseline ? 'before' : 'after'}-${width}-${name}.png`) })
    }
    for (const [filename, next] of [['recording.m4a', 'audio'], ['clip.webm', 'video'], ['archive.zip', 'unsupported'], ['recording.m4a', 'failed']]) {
      state = next
      await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?media=1`)
      await page.locator('section[aria-label="Chat files"]').getByRole('button', { name: 'View ' + filename, exact: true }).click()
      await page.getByTestId('attachment-viewer').waitFor()
      if (!baseline && (next === 'audio' || next === 'video')) await page.getByTestId('attachment-viewer').locator(next).waitFor()
      else if (!baseline) await page.getByTestId('attachment-viewer').getByText(next === 'failed' ? 'Preview unavailable.' : 'Preview is not available for this file. Download it to open it in another app.').waitFor()
      else await page.waitForTimeout(1500)
      await shot('attachment-' + next)
    }
    state = 'audio'
    if (baseline) {
      for (const next of ['audio', 'video', 'failed', 'corrupt', 'unsupported']) {
        state = next
        await open(next === 'unsupported' ? 'unknown.bin' : next === 'video' ? 'clip.webm' : 'recording.m4a')
        await page.getByText('Version 1', { exact: true }).waitFor()
        await page.waitForTimeout(1500)
        await shot(next)
      }
      await context.close()
      continue
    }
    await open('recording.m4a')
    await page.locator('audio').waitFor()
    assert.match(await page.locator('audio').getAttribute('src'), /audio-fixture-.*\.wav/)
    assert.equal(await page.locator('audio').getAttribute('preload'), 'metadata')
    await page.locator('audio').evaluate(async audio => { await audio.play() })
    await page.waitForFunction(() => document.querySelector('audio')?.currentTime > 0)
    await page.locator('audio').evaluate(audio => { audio.pause(); audio.currentTime = 5 })
    await shot('audio')
    state = 'video'
    await open('clip.webm')
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
    await page.locator('video').evaluate(async video => { await video.play(); video.pause() })
    await shot('video')
    state = 'renew'
    await open('recording.m4a')
    await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 2)
    assert.equal(renewalReads, 2, 'expired media request reauthorises once')
    await page.locator('audio').evaluate(async audio => { await audio.play(); audio.pause() })
    for (const next of ['failed', 'corrupt', 'unsupported']) {
      state = next
      await open(next === 'unsupported' ? 'unknown.bin' : 'recording.m4a')
      await page.getByText(next === 'unsupported' ? 'No inline preview for this file type.' : 'Preview unavailable.', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Download', exact: true }).first().waitFor()
      assert.equal(await page.getByText('Loading preview…', { exact: true }).count(), 0)
      await shot(next)
      if (next === 'failed') {
        const fallback = page.locator('.admin-page-body').getByRole('button', { name: 'Download', exact: true })
        await fallback.click()
        const failure = page.getByRole('alert').filter({ hasText: 'Could not download this file. Try again.' })
        await failure.waitFor()
        state = 'audio'
        const retried = page.waitForEvent('download')
        await fallback.click()
        assert.deepEqual(await readFile(await (await retried).path()), wav)
        await failure.waitFor({ state: 'detached' })
      }
      if (next === 'unsupported') {
        const downloaded = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Download', exact: true }).first().click()
        const bytes = await readFile(await (await downloaded).path())
        assert.equal(bytes.length, wav.length, 'download byte count')
        assert.ok(bytes.equals(wav), 'download bytes differ')
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Audio playback, pause/seek, failed fetch, codec rejection and unsupported files passed at 1280/390px')
} finally {
  await browser.close()
  await unlink(mediaPath).catch(() => undefined)
  await unlink(videoPath).catch(() => undefined)
}

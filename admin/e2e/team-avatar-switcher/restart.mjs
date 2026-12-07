import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { teamDirectoryImageUrl } from '../../src/lib/team-avatar.ts'

// Request interception changes the engine's cache behavior. Serve the worker and
// images over separate HTTP origins, and close the whole process between reads.
const listen = async (server) => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}
const workers = new Map()
for (const file of ['sw.js', 'native-admin-cache-worker.js', 'native-admin-cache-store.js', 'native-admin-cache-controller.js']) {
  workers.set('/' + file, await readFile(new URL('../../public/' + file, import.meta.url)))
}
workers.set('/native-admin-cache-copy.js', '') // Only used by the release recovery page.
const app = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
  if (workers.has(path)) response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(workers.get(path))
  else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Team icons</title>')
})
const requests = []
let available = true
const images = createServer((request, response) => {
  requests.push(request.url)
  if (!available) return response.writeHead(503, { 'Cache-Control': 'no-store' }).end()
  response.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=0' })
    .end('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle r="16" fill="red"/></svg>')
})
const profile = await mkdtemp(join(tmpdir(), 'nessie-team-icons-'))
let context
try {
  const origin = await listen(app)
  const directory = await listen(images)
  const launch = async () => {
    context = process.platform === 'darwin'
      ? await webkit.launchPersistentContext(profile)
      : await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROMIUM_PATH || undefined })
    const page = context.pages()[0]
    await page.goto(origin)
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js?nativeCache=1')
      await navigator.serviceWorker.ready
    })
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    return page
  }
  const draw = (page, version) => page.evaluate(async (src) => {
    const image = new Image()
    image.src = src
    document.body.append(image)
    await image.decode()
    navigator.serviceWorker.controller.postMessage({ type: 'nessie.team-picture.loaded', url: image.currentSrc })
    return image.naturalWidth
  }, teamDirectoryImageUrl(`${directory}/teams/team/avatar?size=128&v=${version}`))

  const first = await launch()
  assert.equal(await draw(first, 'first'), 32)
  assert.equal(requests.length, 1)
  await first.waitForFunction(async () => {
    const cached = await caches.match(document.images[0].currentSrc, { cacheName: 'nessie-public-team-pictures-v1' })
    return Boolean(cached)
  })
  await context.close()
  available = false
  const restarted = await launch()
  assert.equal(await draw(restarted, 'first'), 32)
  assert.equal(requests.length, 1, 'a restart paints the saved icon without contacting the provider')
  await assert.rejects(draw(restarted, 'updated'), /EncodingError|decode|Loading error/i)
  available = true
  assert.equal(await draw(restarted, 'updated'), 32)
  assert.equal(requests.length, 3, 'a provider revision retries a failed image and fetches the replacement')
  console.log('Team icon decoded after process restart with zero image requests. Updated version fetched once.')
} finally {
  await context?.close()
  images.close()
  app.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}

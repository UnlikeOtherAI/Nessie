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
  const draw = (page, version, index = 0) => page.evaluate(async (src) => {
    const image = new Image()
    image.src = src
    document.body.append(image)
    await image.decode()
    navigator.serviceWorker.controller.postMessage({ type: 'nessie.team-picture.loaded', url: image.currentSrc })
    return image.naturalWidth
  }, teamDirectoryImageUrl(`${directory}/teams/team-${index}/avatar?size=128${version ? '&v=' + version : ''}`))

  const teams = Array.from({ length: 14 }, (_, index) => index)
  const drawList = (page) => Promise.all(teams.map(index => draw(page, index % 2 ? '' : 'first', index)))
  const first = await launch()
  assert.deepEqual(await drawList(first), teams.map(() => 32))
  assert.equal(requests.length, teams.length)
  await first.evaluate(async count => {
    const cache = await caches.open('nessie-public-team-pictures-v1')
    const deadline = performance.now() + 5_000
    while ((await cache.keys()).length !== count) {
      if (performance.now() >= deadline) throw new Error('The picker did not finish saving the icons')
      await new Promise(done => setTimeout(done, 20))
    }
  }, teams.length)
  await context.close()
  available = false
  const restarted = await launch()
  const start = performance.now()
  assert.deepEqual(await drawList(restarted), teams.map(() => 32))
  const elapsed = Math.round(performance.now() - start)
  assert.equal(requests.length, teams.length, 'a restart paints the saved icons without contacting the provider')
  await assert.rejects(draw(restarted, 'updated'), /EncodingError|decode|Loading error/i)
  available = true
  assert.equal(await draw(restarted, 'updated'), 32)
  assert.equal(requests.length, teams.length + 2, 'a provider revision retries a failed image and fetches the replacement')
  console.log(`${teams.length} team icons decoded in ${elapsed} ms after restart with zero image requests. Updated image recovered on retry.`)
} finally {
  await context?.close()
  images.close()
  app.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDocumentScript, readNativeAdminContentPolicy } from '../../native-admin-cache/build.mjs'
import { chromium } from 'playwright-core'

// Local-only browser conformance. Never imported by a CI test command.
const directory = dirname(fileURLToPath(import.meta.url))
const policy = (await readNativeAdminContentPolicy(resolve(directory, '../../..'))).replaceAll('__NESSIE_NONCE__', 'native-fixture-nonce')
const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE ?? resolve(directory, '../../../.nessie/testing/native-document'))
await mkdir(output, {recursive:true})
const bundle = await buildDocumentScript(resolve(directory, 'document-fixture.mjs'), 'NessieDocumentProbe')
await writeFile(resolve(output, 'document-probe.js'), bundle)
const requests = []
const server = createServer((request, response) => {
  requests.push(request.url)
  response.setHeader('content-type', request.url === '/probe.js' ? 'text/javascript' : 'text/html')
  if (request.url === '/probe.js') response.end(bundle)
  else if (request.url === '/conversation') response.end('<!doctype html><title>Native document probe</title>')
  else { response.writeHead(404); response.end('Unexpected network resource') }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH || undefined})
try {
 for (const mode of ['native','content-policy']) {
  const requestStart = requests.length
  const page = await browser.newPage()
  page.on('console', message => process.stdout.write('BROWSER ' + message.type() + ' ' + message.text() + '\n'))
  page.on('pageerror', error => process.stdout.write('PAGE ERROR ' + error.stack + '\n'))
  await page.goto(origin + '/conversation')
  await page.evaluate(async () => {
    localStorage.setItem('nessie-probe-origin', 'persistent-origin')
    document.cookie = 'nessieProbeReadable=present; Path=/; SameSite=Strict'
    const cache = await caches.open('nessie-native-probe-only')
    await cache.put('/probe-object', new Response('cache-storage-loaded'))
  })
  await page.addScriptTag({url:origin + '/probe.js'})
  if (mode === 'content-policy') await page.evaluate(csp => {
    globalThis.__nessieNativeAdminCachePolicy = {nonce:'native-fixture-nonce', csp}
  }, policy)
  await page.context().setOffline(true)
  await page.evaluate(() => NessieDocumentProbe.runDocumentProbe())
  try {
    await page.waitForFunction(() => documentProbeState.module && documentProbeState.lazyModule
      && documentProbeState.worker && documentProbeState.css && documentProbeState.image
      && documentProbeState.wasm && documentProbeState.cycle && documentProbeState.frame && (documentProbeState.worklet || documentProbeState.workletError), null, {timeout:10000})
  } catch (error) {
    process.stdout.write(JSON.stringify(await page.evaluate(() => ({state:globalThis.documentProbeState,
      frames:[...document.querySelectorAll('iframe')].map(frame => frame.srcdoc)}))) + '\n')
    throw error
  }
  const result = await page.evaluate(() => documentProbeState)
  assert.equal(result.module, 'cached-module-loaded')
  assert.equal(result.boot, 'classic-before-module')
  assert.equal(result.keyRetained, 'cached-lazy-loaded')
  assert.equal(result.wasm, true)
  assert.equal(result.frame, true)
  assert.equal(result.policyPreserved, true)
  assert.equal(result.worklet, true)
  assert.equal(result.cycle, 'cycle-retained')
  assert.equal(result.lazyModule, 'cached-lazy-loaded')
  assert.equal(result.worker, 'cached-worker-loaded')
  assert.equal(result.jsonFetch, 'cached-json-loaded')
  assert.equal(result.meta, origin + '/assets/main.js')
  assert.equal(result.css, 'rgb(12, 34, 56)')
  assert.equal(result.image, 8)
  for (const field of ['cookiePreserved','localStoragePreserved','cachePreserved','secureContext']) assert.equal(result[field], true, field)
  assert.equal(result.error, undefined)
  assert.equal(result.rejection, undefined)
  assert.deepEqual(requests.slice(requestStart).filter(path => path !== '/favicon.ico'), ['/conversation', '/probe.js'])
  await writeFile(resolve(output, 'document-result-' + mode + '.json'), JSON.stringify({result, requests}, null, 2))
  process.stdout.write('PASS ' + mode + ' offline modules, cycles, lazy imports, workers, CSS, images, JSON, WASM, worklets and persistent stores\n')
  await page.close()
 }
} finally { await browser.close(); await new Promise(done => server.close(done)) }

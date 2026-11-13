import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve, dirname, basename, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { buildDocumentScript } from '../../native-admin-cache/build.mjs'
import { writeNativeAdminBundle } from '../../../admin/scripts/native-admin-bundle.mjs'

const directory = dirname(fileURLToPath(import.meta.url))
const repo = resolve(directory, '../../..')
const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE ?? resolve(repo, '.nessie/testing/native-document'))
const root = resolve(output, 'accepted-server')
await mkdir(resolve(root, 'admin-assets'), {recursive:true})
const bundle = await buildDocumentScript(resolve(directory, '../../native-admin-cache/document-cache.mjs'), 'NessieDocumentCache')
const shell = '<!doctype html><title>Native cache shell</title><script src="/native-admin-cache-document.js"></script>'
  + '<script>window.nativeDocumentReady=NessieDocumentCache.openAcceptedAdmin().catch(error=>'
  + '{window.nativeDocumentError=String(error);document.body.textContent="Accepted release unavailable";});</script>'
const release = async label => {
  await writeFile(resolve(root, 'index.html'), '<!doctype html><html><head><title>Release ' + label + '</title></head>'
    + '<body><button id="lazy">Open saved screen</button><output id="result"></output>'
    + '<script type="module" src="/admin-assets/main.js"></script></body></html>')
  await writeFile(resolve(root, 'admin-assets/main.js'), 'window.nativeRelease=' + JSON.stringify(label) + ';'
    + 'document.querySelector("#lazy").onclick=async()=>{const value=await import("./unvisited.js");'
    + 'document.querySelector("#result").textContent=value.default;};')
  await writeFile(resolve(root, 'admin-assets/unvisited.js'), 'export default ' + JSON.stringify(label))
  await writeNativeAdminBundle(root)
  return JSON.parse(await readFile(resolve(root, '.nessie-native-admin-version.json'), 'utf8'))
}
const a = await release('A')
let offline = false
const requests = []
const types = {'.html':'text/html', '.json':'application/json', '.js':'text/javascript'}
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
  requests.push(path)
  if (path === '/conversation') {
    response.writeHead(200, {'content-type':'text/html', 'set-cookie':'nativeFixture=present; HttpOnly; SameSite=Strict; Path=/'})
    response.end(shell); return
  }
  if (path === '/native-admin-cache-document.js') {response.writeHead(200, {'content-type':'text/javascript'});response.end(bundle);return}
  if (path === '/api/probe') {
    response.writeHead(200, {'content-type':'application/json', 'cache-control':'no-store'})
    response.end(JSON.stringify({authenticatedCookie:request.headers.cookie?.includes('nativeFixture=present') === true}));return
  }
  if (offline) {response.writeHead(503);response.end();return}
  const file = resolve(root, '.' + path)
  if (!file.startsWith(root + sep)) {response.writeHead(403);response.end();return}
  try {const bytes = await readFile(file);response.writeHead(200, {'content-type':types[extname(path)] ?? 'application/octet-stream'});response.end(bytes)}
  catch {response.writeHead(404);response.end()}
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = 'http://127.0.0.1:' + server.address().port
let browser
let page
// Chromium's Windows cache backend cannot use long worktree artifact paths.
// Keep one short profile across this journey's restarts, then retire only it.
const profile = await mkdtemp(resolve(tmpdir(), 'nessie-native-cache-'))
const checks = []
const check = name => {checks.push(name);process.stdout.write('PASS ' + name + '\n')}
const launch = async () => {
  browser = await chromium.launchPersistentContext(profile, {
    headless:true, executablePath:process.env.CHROMIUM_PATH || undefined})
  page = browser.pages()[0] ?? await browser.newPage()
  page.on('pageerror', error => process.stdout.write('PAGE ERROR ' + error.stack + '\n'))
  await page.goto(origin + '/conversation')
  await page.waitForFunction(() => window.nativeDocumentReady)
  await page.evaluate(() => window.nativeDocumentReady)
}
const command = message => page.evaluate(message => __nessieNativeAdminDocumentCache.command(message), message)
const assertRelease = async label => {
  await page.waitForFunction(label => window.nativeRelease === label || window.nativeDocumentError, label)
  const observed = await page.evaluate(() => ({release:window.nativeRelease, error:window.nativeDocumentError}))
  assert.equal(observed.release, label, observed.error)
}
const restart = async () => {await browser.close();await launch()}
try {
  await launch(); await assertRelease('A')
  assert.equal((await command({action:'status'})).active, a.version)
  assert.deepEqual(await page.evaluate(async () => (await fetch('/api/probe', {credentials:'include'})).json()), {authenticatedCookie:true})
  assert.equal(await page.evaluate(() => document.cookie.includes('nativeFixture=')), false)
  check('first adoption preserves same-origin HttpOnly cookie requests')
  const b = await release('B')
  await command({action:'dismiss', version:b.version})
  offline = true
  await restart(); await assertRelease('A')
  await page.locator('#lazy').click()
  await page.waitForFunction(() => document.querySelector('#result')?.textContent === 'A')
  assert.equal(await page.locator('#result').textContent(), 'A')
  assert.equal((await command({action:'status'})).dismissed, b.version)
  check('offline process restart retains the declined release and an unvisited lazy screen')
  const legacy = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/')
    const channel = new MessageChannel()
    const result = new Promise(done => {channel.port1.onmessage = event => {channel.port1.close();done(event.data)}})
    registration.active.postMessage({type:'nessie.native-admin-cache', action:'status'}, [channel.port2])
    return result
  })
  assert.equal(legacy.ok, true);assert.equal(legacy.active, a.version)
  check('older accepted clients use the existing MessageChannel command protocol')
  await page.evaluate(async version => {
    const record = await nessieNativeAdminStore.read('release:' + version)
    await (await caches.open(record.cacheName)).delete('/admin-assets/unvisited.js')
  }, a.version)
  const protocol = await browser.newCDPSession(page)
  await protocol.send('Network.clearBrowserCache')
  await protocol.detach()
  await restart()
  assert.ok(await page.evaluate(() => globalThis.nativeDocumentError))
  assert.equal(await page.evaluate(() => globalThis.nativeRelease), undefined)
  check('an incomplete offline release refuses execution without selecting a newer deployment')
  offline = false
  const beforeRepair = requests.length
  await restart();await assertRelease('A')
  assert.equal(requests.slice(beforeRepair).includes('/.nessie-native-admin-version.json'), false)
  check('recovery repairs the exact accepted release')
  const status = await command({action:'status'})
  const accepted = await command({action:'accept', ...b, operationId:crypto.randomUUID(),
    expectedGeneration:status.generation, deadline:Date.now() + 60000})
  assert.equal(accepted.operation.status, 'committed')
  assert.equal(await page.evaluate(() => window.nativeRelease), 'A')
  offline = true
  await restart();await assertRelease('B')
  check('explicit acceptance changes the next document and survives an offline restart')
  await writeFile(resolve(output, 'accepted-results.json'), JSON.stringify({a,b,checks,requests}, null, 2))
} finally {
  await browser?.close()
  await new Promise(done => server.close(done))
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()))
  assert.ok(basename(profile).startsWith('nessie-native-cache-'))
  await rm(profile, {recursive:true, force:true})
}

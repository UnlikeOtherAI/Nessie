import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { openNativeCacheContext, waitForNativeCache } from './browser.mjs'
import { serveAdminCache } from './server.mjs'

const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
await mkdir(output, { recursive: true })
const fixture = await serveAdminCache({ directory: resolve(process.env.NATIVE_ADMIN_CACHE_DIST) })
const profile = resolve(output, 'profile')
let context
const inspect = (page) => page.evaluate(async () => {
  const databases = await indexedDB.databases()
  let records = []
  if (databases.some((db) => db.name === 'nessie-native-admin-v1')) {
    records = await new Promise((done, reject) => {
      const request = indexedDB.open('nessie-native-admin-v1')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const read = db.transaction('records').objectStore('records').getAll()
        read.onsuccess = () => { db.close(); done(read.result) }
        read.onerror = () => { db.close(); reject(read.error) }
      }
    })
  }
  return {
    at: Date.now(), href: location.href,
    records: records.map((record) => ({ key: record.key, phase: record.phase,
      version: record.version, active: record.active, selected: record.selected, status: record.status,
      cacheName: record.cacheName, files: record.files?.length })),
    caches: await Promise.all((await caches.keys()).map(async (name) => ({ name,
      files: (await (await caches.open(name)).keys()).length }))),
    registrations: (await navigator.serviceWorker.getRegistrations()).map((registration) => ({
      scope: registration.scope, active: registration.active?.scriptURL, waiting: registration.waiting?.scriptURL,
    })),
    controller: navigator.serviceWorker.controller?.scriptURL,
    storage: await navigator.storage.estimate(),
  }
})
const save = async (name, page) => {
  const snapshot = await inspect(page)
  await writeFile(resolve(output, `${name}.json`), JSON.stringify(snapshot, null, 2))
  process.stdout.write(`${JSON.stringify({ name, ...snapshot })}\n`)
}
try {
  context = await openNativeCacheContext(profile)
  let page = context.pages()[0]
  await page.goto(`${fixture.origin}/channels`)
  await page.getByText('CTO conversation 1', { exact: true }).filter({ visible: true }).first().waitFor()
  const version = await page.locator('meta[name="nessie-admin-release"]').getAttribute('content')
  await waitForNativeCache(page, version)
  await save('cold-complete', page)
  await context.close()
  fixture.resetRequests()
  context = await openNativeCacheContext(profile)
  page = context.pages()[0]
  // This control-file document mounts no app and cannot repair the selected
  // release before its persisted metadata and cache are inspected.
  await page.goto(`${fixture.origin}/native-admin-cache-store.js`)
  await save('restart-before-app', page)
  fixture.resetRequests()
  await page.goto(`${fixture.origin}/channels`)
  await page.getByText('CTO conversation 1', { exact: true }).filter({ visible: true }).first().waitFor()
  await save('restart-after-app', page)
  const objects = fixture.requests.filter((request) => request.path.startsWith('/.nessie-native-admin/objects/'))
  process.stdout.write(`${JSON.stringify({ objectRequests: objects.length,
    objectBytes: objects.reduce((sum, request) => sum + request.bytes, 0) })}\n`)
  assert.equal(objects.length, 0, 'complete seeded release needs no immutable-object repair after process restart')
} finally { await context?.close(); await fixture.close() }

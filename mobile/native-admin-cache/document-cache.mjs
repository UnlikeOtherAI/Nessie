import '../../admin/public/native-admin-cache-store.js'
import '../../admin/public/native-admin-cache-controller.js'
import { renderAdminDocument } from './render-document.mjs'
import { loadLinkedModuleSources } from './release-resources.mjs'

const HEX = /^[a-f0-9]{64}$/

/** The iOS shell owns one persistent main document; browser profiles have no cache bridge. */
export const createDocumentCacheClient = () => {
  const key = 'nessie-native-admin-document'
  let id = sessionStorage.getItem(key)
  if (!id) { id = crypto.randomUUID(); sessionStorage.setItem(key, id) }
  const source = { id, url: location.href }
  const store = globalThis.nessieNativeAdminStore
  const controller = globalThis.createNessieNativeAdminCacheController(async () => [source])
  const command = async message => ({ ok:true, protocol:1, maxOperationMs:store.MAX_OPERATION_MS,
    ...await controller.command({type:'nessie.native-admin-cache', ...message}, source) })
  return { source, store, controller, command }
}

/** Accepted older admin releases use this exact worker command interface. No worker is registered. */
export const installDocumentCacheClient = client => {
  // A previously accepted document can predate native release notes. Keep
  // its fallback readable while declining any new hosted bundle on its behalf.
  const command = async message => {
    if (globalThis.__nessieNativeShell?.nativeReleaseNotes === 1) {
      if (message.action === 'status') return { ...await client.command(message), cacheable:false }
      if (message.action === 'accept') return { ok:false, protocol:1, code:'unsupported-worker' }
    }
    return client.command(message)
  }
  const worker = new EventTarget()
  Object.assign(worker, { state:'activated', scriptURL:new URL('/sw.js?native=1', location.origin).href,
    postMessage: (message, ports) => {
      const port = ports?.[0]
      if (message?.type !== 'nessie.native-admin-cache' || !port) return
      command(message).then(result => port.postMessage(result), error =>
        port.postMessage({ok:false, protocol:1, code:error.code ?? 'cache-failed'}))
    } })
  const registration = new EventTarget()
  Object.assign(registration, { active:worker, installing:null, waiting:null,
    scope:new URL('/', location.origin).href, updateViaCache:'all', update:async () => registration })
  const container = new EventTarget()
  Object.assign(container, { controller:worker, ready:Promise.resolve(registration),
    getRegistration:async () => registration,
    getRegistrations:async () => [registration],
    register:async (script, options) => {
      const url = new URL(script, location.href)
      if (url.origin !== location.origin || url.pathname !== '/sw.js') throw new Error('Unsupported native worker')
      registration.updateViaCache = options?.updateViaCache ?? 'all'
      return registration
    } })
  Object.defineProperty(navigator, 'serviceWorker', {value:container, configurable:true})
  Object.defineProperty(globalThis, '__nessieNativeAdminDocumentCache', {value:{command}, configurable:true})
}

const currentRelease = async () => {
  const response = await fetch('/.nessie-native-admin-version.json', {cache:'no-store', credentials:'omit',
    redirect:'error', signal:AbortSignal.timeout(1000)})
  if (!response.ok) throw new Error('Admin version unavailable')
  const text = await response.text()
  if (text.length > 1024) throw new Error('Invalid admin version')
  const release = JSON.parse(text)
  if (release.schema !== 1 || !HEX.test(release.version) || !HEX.test(release.manifestSha256)) {
    throw new Error('Invalid admin version')
  }
  return release
}

export const readAcceptedAdmin = async client => {
  let release = await client.store.pinNavigation(client.source.id)
  if (!release) {
    const state = await client.store.state()
    const selected = state.selected ?? state.active
    const descriptor = selected ? {version:selected} : await currentRelease()
    await client.command({action:'status', version:descriptor.version})
    const status = await client.command({action:'status'})
    await client.command({action:'seed', ...descriptor, operationId:crypto.randomUUID(),
      expectedGeneration:status.generation, deadline:Date.now() + client.store.MAX_OPERATION_MS})
    release = await client.store.pinNavigation(client.source.id)
  }
  if (!release) throw new Error('Accepted release unavailable')
  const [cache, linkedCache] = await Promise.all([
    caches.open(release.cacheName),
    caches.open(release.cacheName + '-linked-v1').catch(() => null),
  ])
  const remaining = [...release.entries]
  const files = []
  const prefetchedLinked = new Map()
  await Promise.all(Array.from({length:16}, async () => {
    while (remaining.length) {
      const entry = remaining.shift()
      const isModule = /\.m?js$/.test(entry.url)
      let response
      const [cached, linkedHit] = await Promise.all([
        cache.match(entry.url),
        isModule && linkedCache ? linkedCache.match(entry.url).catch(() => undefined) : Promise.resolve(undefined),
      ])
      let verifiedFromCache = false
      if (cached) {
        try {
          response = await client.controller.verifiedResponse(entry, cached)
          verifiedFromCache = true
        } catch {}
      }
      if (!response) {
        response = await client.controller.loadFile(entry, release)
        await cache.put(entry.url, response.clone())
      }
      const [buffer, linkedText] = await Promise.all([
        response.arrayBuffer(),
        verifiedFromCache && linkedHit ? linkedHit.text().catch(() => undefined) : Promise.resolve(undefined),
      ])
      if (typeof linkedText === 'string') prefetchedLinked.set(entry.url, linkedText)
      files.push({path:entry.url, type:response.headers.get('content-type') || 'application/octet-stream',
        bytes:new Uint8Array(buffer)})
    }
  }))
  if (!files.some(file => file.path === '/index.html')) throw new Error('Accepted entry unavailable')
  return { release, files, prefetchedLinked }
}

export const openAcceptedAdmin = async () => {
  const client = createDocumentCacheClient()
  const { release, files, prefetchedLinked } = await readAcceptedAdmin(client)
  const linkedSources = await loadLinkedModuleSources(files, release.cacheName, location.origin, prefetchedLinked)
    .catch(() => null)
  installDocumentCacheClient(client)
  renderAdminDocument(files, linkedSources)
  // The same cache owner survives document replacement and supports old and new
  // accepted client commands. Authority and credential storage are unchanged.
  void client.controller.collect().catch(() => undefined)
  return release.version
}

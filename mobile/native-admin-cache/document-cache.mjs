import '../../admin/public/native-admin-cache-store.js'
import '../../admin/public/native-admin-cache-controller.js'
import { renderAdminDocument } from './render-document.mjs'
import {
  collectCssUrls, collectHtmlBootPaths, createLinkedModuleLoader,
} from './release-resources.mjs'

const HEX = /^[a-f0-9]{64}$/
const JS_PATH = /\.m?js$/

const sha256Hex = async (bytes) => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  byte => byte.toString(16).padStart(2, '0'),
).join('')

/** The iOS shell owns one persistent main document; browser profiles have no cache bridge. */
export const createDocumentCacheClient = () => {
  const key = 'nessie-native-admin-document'
  let id = sessionStorage.getItem(key)
  if (!id) { id = crypto.randomUUID(); sessionStorage.setItem(key, id) }
  const source = { id, url: location.href }
  const store = globalThis.nessieNativeAdminStore
  const controller = globalThis.createNessieNativeAdminCacheController(async () => [source])
  const command = async message => ({ ok: true, protocol: 1, maxOperationMs: store.MAX_OPERATION_MS,
    ...await controller.command({ type: 'nessie.native-admin-cache', ...message }, source) })
  return { source, store, controller, command }
}

/** Accepted older admin releases use this exact worker command interface. No worker is registered. */
export const installDocumentCacheClient = client => {
  const worker = new EventTarget()
  Object.assign(worker, { state: 'activated', scriptURL: new URL('/sw.js?native=1', location.origin).href,
    postMessage: (message, ports) => {
      const port = ports?.[0]
      if (message?.type !== 'nessie.native-admin-cache' || !port) return
      client.command(message).then(result => port.postMessage(result), error =>
        port.postMessage({ ok: false, protocol: 1, code: error.code ?? 'cache-failed' }))
    } })
  const registration = new EventTarget()
  Object.assign(registration, { active: worker, installing: null, waiting: null,
    scope: new URL('/', location.origin).href, updateViaCache: 'all', update: async () => registration })
  const container = new EventTarget()
  Object.assign(container, { controller: worker, ready: Promise.resolve(registration),
    getRegistration: async () => registration,
    getRegistrations: async () => [registration],
    register: async (script, options) => {
      const url = new URL(script, location.href)
      if (url.origin !== location.origin || url.pathname !== '/sw.js') throw new Error('Unsupported native worker')
      registration.updateViaCache = options?.updateViaCache ?? 'all'
      return registration
    } })
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true })
  Object.defineProperty(globalThis, '__nessieNativeAdminDocumentCache', { value: { command: client.command }, configurable: true })
}

const currentRelease = async () => {
  const response = await fetch('/.nessie-native-admin-version.json', { cache: 'no-store', credentials: 'omit',
    redirect: 'error', signal: AbortSignal.timeout(1000) })
  if (!response.ok) throw new Error('Admin version unavailable')
  const text = await response.text()
  if (text.length > 1024) throw new Error('Invalid admin version')
  const release = JSON.parse(text)
  if (release.schema !== 1 || !HEX.test(release.version) || !HEX.test(release.manifestSha256)) {
    throw new Error('Invalid admin version')
  }
  return release
}

const verifyCachedEntry = async (entry, response) => {
  const type = response.headers.get('content-type') ?? ''
  if ((entry.url.endsWith('.js') || entry.url.endsWith('.mjs')) && !/javascript/.test(type)
    || entry.url === '/index.html' && !type.includes('text/html')) {
    throw new Error('Invalid admin bundle content type')
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length !== entry.bytes || await sha256Hex(bytes) !== entry.sha256) {
    throw new Error('Admin bundle integrity failed')
  }
  return { path: entry.url, type: type || 'application/octet-stream', bytes }
}

export const readAcceptedAdmin = async client => {
  let release = await client.store.pinNavigation(client.source.id)
  if (!release) {
    const state = await client.store.state()
    const selected = state.selected ?? state.active
    const descriptor = selected ? { version: selected } : await currentRelease()
    await client.command({ action: 'status', version: descriptor.version })
    const status = await client.command({ action: 'status' })
    await client.command({ action: 'seed', ...descriptor, operationId: crypto.randomUUID(),
      expectedGeneration: status.generation, deadline: Date.now() + client.store.MAX_OPERATION_MS })
    release = await client.store.pinNavigation(client.source.id)
  }
  if (!release) throw new Error('Accepted release unavailable')
  const entryByPath = new Map(release.entries.map(entry => [entry.url, entry]))
  if (!entryByPath.has('/index.html')) throw new Error('Accepted entry unavailable')
  const cache = await caches.open(release.cacheName)
  const originPrefix = location.origin

  // Start the CacheStorage completeness check in parallel with loading the boot closure,
  // then await completeness before rendering so an incomplete offline release still refuses execution.
  const completenessCheck = (async () => {
    const keys = await cache.keys()
    const present = new Set()
    for (let i = 0; i < keys.length; i++) {
      const url = keys[i].url
      present.add(url.startsWith(originPrefix) ? url.slice(originPrefix.length) : new URL(url).pathname)
    }
    const missing = release.entries.filter(entry => !present.has(entry.url))
    if (!missing.length) return
    const queue = [...missing]
    await Promise.all(Array.from({ length: Math.min(16, queue.length) }, async () => {
      while (queue.length) {
        const entry = queue.shift()
        const response = await client.controller.loadFile(entry, release)
        await cache.put(entry.url, response)
      }
    }))
  })()

  const loadFile = async (path) => {
    const entry = entryByPath.get(path)
    if (!entry) throw new Error('Accepted release file unavailable: ' + path)
    const cached = await cache.match(entry.url)
    if (cached) {
      try { return await verifyCachedEntry(entry, cached) } catch {}
    }
    const response = await client.controller.loadFile(entry, release)
    await cache.put(entry.url, response.clone())
    return {
      path: entry.url,
      type: response.headers.get('content-type') || 'application/octet-stream',
      bytes: new Uint8Array(await response.arrayBuffer()),
    }
  }

  const manifestPaths = new Set(entryByPath.keys())
  const resolve = (value, base = '/index.html') => {
    if (typeof value !== 'string' || !value || value.trim() !== value || /^[?#]/.test(value)) return null
    try {
      const url = new URL(value, new URL(base, location.origin))
      return url.origin === location.origin && manifestPaths.has(url.pathname) ? url.pathname : null
    } catch { return null }
  }
  const loadLinked = createLinkedModuleLoader({
    cacheName: release.cacheName,
    manifestPaths,
    origin: location.origin,
    loadFile,
  })

  // Load only the initial boot closure before document.write; lazy routes, locales and media load on demand.
  const decoder = new TextDecoder()
  const entryFile = await loadFile('/index.html')
  const bootFiles = new Map([['/index.html', entryFile]])
  const bootLinked = new Map()
  const boot = collectHtmlBootPaths(decoder.decode(entryFile.bytes), resolve)

  const loadedStyles = new Set()
  const loadStyleTree = async (path) => {
    if (loadedStyles.has(path)) return
    loadedStyles.add(path)
    const file = await loadFile(path)
    bootFiles.set(path, file)
    const deps = collectCssUrls(decoder.decode(file.bytes), path, resolve)
    await Promise.all(deps.map(dep => dep.endsWith('.css')
      ? loadStyleTree(dep)
      : loadFile(dep).then(loaded => { bootFiles.set(dep, loaded) })))
  }

  const loadModuleTree = async (roots) => {
    const visited = new Set()
    const frontier = [...roots]
    while (frontier.length) {
      const batch = frontier.splice(0, 16).filter(p => !visited.has(p) && JS_PATH.test(p))
      for (const p of batch) visited.add(p)
      if (!batch.length) continue
      const records = await Promise.all(batch.map(async p => [p, await loadLinked(p)]))
      for (const [p, record] of records) {
        bootLinked.set(p, record)
        for (const dep of record.dependencies) {
          if (!visited.has(dep) && JS_PATH.test(dep)) frontier.push(dep)
        }
      }
    }
  }

  await Promise.all([
    completenessCheck,
    loadModuleTree(boot.moduleEntries),
    ...boot.styleEntries.map(loadStyleTree),
    ...boot.assetEntries.map(path => loadFile(path).then(loaded => { bootFiles.set(path, loaded) })),
  ])

  return {
    release,
    files: [...bootFiles.values()],
    linkedSources: bootLinked,
    options: { manifestPaths, cacheName: release.cacheName, loadFile, loadLinked },
  }
}

export const openAcceptedAdmin = async () => {
  const client = createDocumentCacheClient()
  const { release, files, linkedSources, options } = await readAcceptedAdmin(client)
  installDocumentCacheClient(client)
  renderAdminDocument(files, linkedSources, options)
  // The same cache owner survives document replacement and supports old and new
  // accepted client commands. Authority and credential storage are unchanged.
  void client.controller.collect().catch(() => undefined)
  return release.version
}

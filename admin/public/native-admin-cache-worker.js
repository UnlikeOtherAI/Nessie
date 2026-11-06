/* Complete, accepted native admin releases. API responses never enter this store. */
(() => {
  const PREFIX = 'nessie-native-admin-'
  const DATABASE = 'nessie-native-admin-v1'
  const MAX_BYTES = 256 * 1024 * 1024
  const MAX_FILE_BYTES = 64 * 1024 * 1024
  const HEX = /^[a-f0-9]{64}$/
  const pendingStages = new Map()
  const pins = new Map()
  let database

  const openDatabase = () => database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('records')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => { database = undefined; reject(request.error) }
  })
  const read = async (key) => new Promise((resolve, reject) => {
    openDatabase().then((db) => {
      const request = db.transaction('records').objectStore('records').get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }, reject)
  })
  const write = async (key, value) => {
    const db = await openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('records', 'readwrite')
      transaction.objectStore('records').put(value, key)
      transaction.oncomplete = resolve
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
  }
  const state = async () => await read('state') ?? { active: null, previous: null, dismissed: null }
  const updateState = async (change) => {
    const db = await openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('records', 'readwrite')
      const store = transaction.objectStore('records')
      const request = store.get('state')
      let result
      let error
      request.onsuccess = () => {
        try {
          result = change(request.result ?? { active: null, previous: null, dismissed: null })
          store.put(result, 'state')
        } catch (failure) { error = failure; transaction.abort() }
      }
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(error ?? transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
  }
  const hash = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (byte) => byte.toString(16).padStart(2, '0')).join('')
  const bytesWithinLimit = async (response, limit) => {
    if (Number(response.headers.get('content-length')) > limit) throw new Error('Bundle file exceeds size limit')
    const reader = response.body.getReader()
    const chunks = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > limit) throw new Error('Bundle file exceeds size limit')
        chunks.push(value)
      }
    } catch (error) { await reader.cancel(); throw error }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    return bytes
  }
  const validPath = (path) => typeof path === 'string' && /^\/[a-zA-Z0-9/_.-]+$/.test(path)
    && !path.split('/').some((part) => part === '.' || part === '..')
    && !path.startsWith('//') && path !== '/sw.js' && path !== '/native-admin-cache-worker.js'
    && !path.startsWith('/api/') && !path.startsWith('/e2e/') && !path.startsWith('/native-admin-bundles/')
    && path !== '/admin-version.json' && (!path.endsWith('.html') || path === '/index.html')
  const validateManifest = (manifest, version) => {
    if (!manifest || manifest.schema !== 1 || manifest.version !== version || !HEX.test(version)
      || !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 3000) {
      throw new Error('Invalid admin bundle manifest')
    }
    let bytes = 0
    const seen = new Set()
    for (const file of manifest.files) {
      if (!validPath(file.url) || seen.has(file.url) || !HEX.test(file.sha256)
        || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > MAX_FILE_BYTES) {
        throw new Error('Invalid admin bundle file')
      }
      seen.add(file.url)
      bytes += file.bytes
    }
    if (!seen.has('/index.html') || bytes > MAX_BYTES) throw new Error('Incomplete or oversized admin bundle')
    return manifest
  }
  const staticFetch = async (path, cache) => {
    const response = await fetch(path, { credentials: 'omit', redirect: 'error', cache,
      signal: AbortSignal.timeout(30_000) })
    if (!response.ok || new URL(response.url).origin !== self.location.origin) throw new Error('Admin bundle unavailable')
    return response
  }
  const stage = (version, manifestSha256) => {
    if (!HEX.test(version) || (manifestSha256 !== undefined && !HEX.test(manifestSha256))) {
      return Promise.reject(new Error('Invalid admin release'))
    }
    if (pendingStages.has(version)) return pendingStages.get(version)
    const operation = (async () => {
      const existing = await read(`release:${version}`)
      if (existing && await caches.has(existing.cacheName)) return existing
      const response = await staticFetch(`/native-admin-bundles/${version}.json`, 'no-store')
      const raw = await bytesWithinLimit(response, 1024 * 1024)
      if (manifestSha256 && await hash(raw) !== manifestSha256) throw new Error('Admin manifest integrity failed')
      const manifest = validateManifest(JSON.parse(new TextDecoder().decode(raw)), version)
      const cacheName = `${PREFIX}${version}-${crypto.randomUUID()}`
      const cache = await caches.open(cacheName)
      const remaining = [...manifest.files]
      try {
        await Promise.all(Array.from({ length: 4 }, async () => {
          for (;;) {
            const file = remaining.shift()
            if (!file) return
            const response = await staticFetch(file.url, file.url.startsWith('/admin-assets/') ? 'force-cache' : 'no-store')
            const bytes = await bytesWithinLimit(response, Math.min(file.bytes, MAX_FILE_BYTES))
            if (bytes.length !== file.bytes || await hash(bytes) !== file.sha256) throw new Error('Admin bundle integrity failed')
            const type = response.headers.get('content-type') ?? ''
            if ((file.url.endsWith('.js') || file.url.endsWith('.mjs')) && !/javascript/.test(type)
              || file.url === '/index.html' && !type.includes('text/html')) throw new Error('Invalid admin bundle content type')
            const headers = new Headers(response.headers)
            // Fetch decoded compressed responses already; saved bytes need matching headers.
            headers.delete('content-encoding'); headers.delete('content-length')
            await cache.put(file.url, new Response(bytes, { status: 200, headers }))
          }
        }))
        if (!await caches.has(cacheName)) throw new Error('Admin download was retired before completion')
        const release = { version, cacheName, files: manifest.files.map((file) => file.url) }
        await write(`release:${version}`, release)
        return release
      } catch (error) { await caches.delete(cacheName); throw error }
    })().finally(() => pendingStages.delete(version))
    pendingStages.set(version, operation)
    return operation
  }
  const pin = async (id, version) => {
    if (!id) return
    pins.set(id, version)
    await write(`client:${id}`, version)
  }
  const clientVersion = async (id) => {
    if (!id) return null
    if (pins.has(id)) return pins.get(id)
    const version = await read(`client:${id}`)
    if (version) pins.set(id, version)
    return version
  }
  const cleanup = async () => {
    if (pendingStages.size) return
    const current = await state()
    const keep = new Set([current.active, current.previous])
    for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      keep.add(await clientVersion(client.id))
    }
    const names = new Set()
    for (const version of keep) {
      const release = version && await read(`release:${version}`)
      if (release) names.add(release.cacheName)
    }
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && !names.has(name) && !pendingStages.size) await caches.delete(name)
    }
  }
  self.addEventListener('message', (event) => {
    const message = event.data
    const port = event.ports?.[0]
    if (message?.type !== 'nessie.native-admin-cache' || !port || !event.source?.id) return
    event.waitUntil((async () => {
      try {
        if (message.action === 'status') {
          const current = await state()
          if (HEX.test(message.version) && await read(`release:${message.version}`)) await pin(event.source.id, message.version)
          port.postMessage({ ok: true, ...current })
          await cleanup()
        } else if (message.action === 'seed' || message.action === 'accept') {
          const release = await stage(message.version, message.manifestSha256)
          const current = await updateState((old) => {
            if (message.action === 'seed') return old.active ? old : { ...old, active: release.version }
            if (!HEX.test(message.fromVersion) || old.active && old.active !== message.fromVersion
              && old.active !== release.version) throw new Error('Another window has accepted a different release')
            return { active: release.version,
              previous: old.active !== release.version ? old.active : old.previous, dismissed: null }
          })
          if (message.action === 'seed' && current.active === message.version) await pin(event.source.id, message.version)
          port.postMessage({ ok: true, ...current })
          await cleanup()
        } else if (message.action === 'dismiss') {
          if (!HEX.test(message.version)) throw new Error('Invalid admin release')
          await updateState((old) => ({ ...old, dismissed: message.version }))
          port.postMessage({ ok: true })
        } else throw new Error('Unknown admin cache action')
      } catch (error) { port.postMessage({ ok: false, error: error.message }) }
    })())
  })
  const isAppNavigation = (path) => !path.startsWith('/api/') && !path.startsWith('/site-agent/')
    && !path.startsWith('/newsletter/') && !path.startsWith('/contact/')
    && (path === '/index.html' || !path.split('/').at(-1).includes('.'))
  self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== self.location.origin) return
    const navigation = request.mode === 'navigate' && isAppNavigation(url.pathname)
    if (!navigation && (url.pathname.startsWith('/api/') || url.pathname === '/admin-version.json'
      || url.pathname.startsWith('/native-admin-bundles/') || url.pathname.endsWith('sw.js')
      || url.pathname === '/native-admin-cache-worker.js')) return
    event.respondWith((async () => {
      const current = await state()
      const version = navigation ? current.active : await clientVersion(event.clientId)
      if (!version) return fetch(request)
      const release = await read(`release:${version}`)
      if (!release) return new Response('Accepted admin bundle is unavailable', { status: 503 })
      const path = navigation ? '/index.html' : url.pathname
      if (!release.files.includes(path)) {
        if (url.pathname.startsWith('/admin-assets/')) return new Response('File is outside the accepted release', { status: 503 })
        return fetch(request)
      }
      const cached = await (await caches.open(release.cacheName)).match(path)
      if (!cached) return new Response('Accepted admin bundle needs repair', { status: 503 })
      if (navigation) await pin(event.resultingClientId, version)
      return cached
    })())
  })
})()

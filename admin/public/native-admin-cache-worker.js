/* Native admin bytes are immutable; the store owns every activation and retirement. */
(() => {
  const PREFIX = 'nessie-native-admin-'
  const MAX_BYTES = 256 * 1024 * 1024
  const MAX_FILE_BYTES = 64 * 1024 * 1024
  const HEX = /^[a-f0-9]{64}$/
  const store = self.nessieNativeAdminStore
  const running = new Map()
  const controllers = new Map()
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
    && !path.startsWith('/api/') && !path.startsWith('/e2e/') && !path.startsWith('/.nessie-native-admin/')
    && path !== '/.nessie-native-admin-version.json' && (!path.endsWith('.html') || path === '/index.html')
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
  const objectPath = (file) => `/.nessie-native-admin/objects/${file.sha256}${/\.[a-zA-Z0-9]+$/.exec(file.url)?.[0] ?? '.bin'}`
  const fetchResource = async (path, cache, signal, consume) => {
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (signal?.aborted) controller.abort()
    signal?.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(abort, 30_000)
    try {
      const response = await fetch(path, { credentials: 'omit', redirect: 'error', cache,
        mode: 'same-origin', signal: controller.signal })
      if (!response.ok || new URL(response.url).origin !== self.location.origin) throw new Error('Admin bundle unavailable')
      return await consume(response)
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
  }
  const verifiedResponse = async (file, response) => {
    const bytes = await bytesWithinLimit(response, Math.min(file.bytes, MAX_FILE_BYTES))
    if (bytes.length !== file.bytes || await hash(bytes) !== file.sha256) throw new Error('Admin bundle integrity failed')
    const type = response.headers.get('content-type') ?? ''
    if ((file.url.endsWith('.js') || file.url.endsWith('.mjs')) && !/javascript/.test(type)
      || file.url === '/index.html' && !type.includes('text/html')) throw new Error('Invalid admin bundle content type')
    const headers = new Headers(response.headers)
    headers.delete('content-encoding'); headers.delete('content-length')
    // Immutable archive objects are served under logical release paths here.
    // Stable public filenames must never escape their document's release pin
    // through a browser memory/HTTP cache shared by another open document.
    headers.set('cache-control', 'no-store')
    return new Response(bytes, { status: 200, headers })
  }
  const loadFile = async (file, previous, signal) => {
    const saved = previous?.entries.find((entry) => entry.sha256 === file.sha256 && entry.bytes === file.bytes)
    if (saved) {
      const response = await (await caches.open(previous.cacheName)).match(saved.url)
      if (response) {
        try { return await verifiedResponse(file, response) } catch { /* Repair this immutable object. */ }
      }
    }
    try {
      return await fetchResource(file.url, 'only-if-cached', signal, (response) => verifiedResponse(file, response))
    } catch { /* Only-if-cached is optional in WebKit and never issues a network request. */ }
    try {
      return await fetchResource(objectPath(file), 'force-cache', signal, (response) => verifiedResponse(file, response))
    } catch (error) {
      if (signal?.aborted) throw error
      // A failed or corrupt HTTP-cache object must not permanently poison an
      // exact-release repair. Re-read that same immutable object from its origin.
      return fetchResource(objectPath(file), 'reload', signal, (response) => verifiedResponse(file, response))
    }
  }
  const prepare = async (op, manifestSha256, signal) => {
    const existing = await store.attach(op.id)
    if (existing && await caches.has(existing.cacheName)) {
      const paths = new Set((await (await caches.open(existing.cacheName)).keys()).map((request) => new URL(request.url).pathname))
      if (existing.files.every((path) => paths.has(path))) return existing
    }
    const raw = await fetchResource(`/.nessie-native-admin/manifests/${op.version}.json`, 'force-cache', signal,
      (response) => bytesWithinLimit(response, 1024 * 1024))
    if (manifestSha256 && await hash(raw) !== manifestSha256) throw new Error('Admin manifest integrity failed')
    const manifest = validateManifest(JSON.parse(new TextDecoder().decode(raw)), op.version)
    const cacheName = `${PREFIX}${op.version}-${crypto.randomUUID()}`
    await store.startCache(op.id, cacheName)
    const cache = await caches.open(cacheName)
    const remaining = [...manifest.files]
    const active = (await store.state()).active
    const previous = active ? await store.read(`release:${active}`) : null
    let failure
    const results = await Promise.allSettled(Array.from({ length: 4 }, async () => {
      for (;;) {
        if (failure || signal.aborted) return
        await store.assertPreparing(op.id)
        const file = remaining.shift()
        if (!file) return
        try {
          const response = await loadFile(file, previous, signal)
          await store.assertPreparing(op.id)
          await cache.put(file.url, response)
        } catch (error) { failure = error; controllers.get(op.id)?.abort(); throw error }
      }
    }))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
    await store.assertPreparing(op.id)
    if (remaining.length || signal.aborted || !await caches.has(cacheName)) throw new Error('Admin download interrupted')
    return store.completeCache(op.id, { version: op.version, cacheName,
      entries: manifest.files, files: manifest.files.map((file) => file.url) })
  }
  const collect = async () => {
    const sampledAt = Date.now()
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const retired = await store.retire(new Set(clients.map((client) => client.id)), sampledAt)
    await Promise.all(retired.map((name) => caches.delete(name)))
    await store.forgetRetired(retired)
  }
  const perform = (input) => {
    if (running.has(input.id)) return running.get(input.id)
    const work = (async () => {
      const op = await store.begin(input)
      if (op.status === 'committed') return { ...await store.state(), operation: op }
      await store.assertPreparing(op.id)
      const controller = new AbortController()
      controllers.set(op.id, controller)
      const timer = setTimeout(() => controller.abort(), Math.max(0, op.deadline - Date.now()))
      try {
        await prepare(op, input.manifestSha256, controller.signal)
        return await store.commit(op.id)
      } catch (error) {
        await store.stop(op.id, 'failed')
        throw error
      } finally {
        clearTimeout(timer); controllers.delete(op.id)
      }
    })().finally(() => running.delete(input.id))
    running.set(input.id, work)
    return work
  }
  self.addEventListener('message', (event) => {
    const message = event.data
    const port = event.ports?.[0]
    if (message?.type !== 'nessie.native-admin-cache' || !port || !event.source?.id) return
    event.waitUntil((async () => {
      try {
        let result
        if (message.action === 'status') {
          const cacheable = isAppNavigation(new URL(event.source.url).pathname)
          if (cacheable && HEX.test(message.version)) {
            result = await store.clientState(event.source.id, message.version)
          } else result = { ...await store.state(),
            pinnedVersion: cacheable ? (await store.read(`client:${event.source.id}`))?.version ?? null : null }
          result = { ...result, cacheable }
        } else if (message.action === 'seed' || message.action === 'accept') {
          if (!isAppNavigation(new URL(event.source.url).pathname)) throw store.failure('public-document')
          if (!HEX.test(message.version) || !/^[a-zA-Z0-9-]{1,100}$/.test(message.operationId)
            || message.manifestSha256 !== undefined && !HEX.test(message.manifestSha256)) throw store.failure('invalid-operation')
          result = await perform({ id: message.operationId, owner: event.source.id, kind: message.action,
            version: message.version, expectedGeneration: message.expectedGeneration,
            deadline: message.deadline, manifestSha256: message.manifestSha256 })
          if (message.action === 'seed') await store.pin(event.source.id, message.version)
        } else if (message.action === 'dismiss') {
          if (!HEX.test(message.version)) throw store.failure('invalid-release')
          result = await store.dismiss(message.version)
        } else if (message.action === 'operation' || message.action === 'cancel') {
          const op = await store.read(`operation:${message.operationId}`)
          if (op && op.owner !== event.source.id) throw store.failure('operation-owner')
          if (message.action === 'cancel') {
            if (!/^[a-zA-Z0-9-]{1,100}$/.test(message.operationId) || !HEX.test(message.version)) throw store.failure('invalid-operation')
            result = { operation: await store.stop(message.operationId, 'cancelled', { owner: event.source.id, version: message.version }) }
            controllers.get(message.operationId)?.abort()
          } else result = { operation: op ?? null }
        } else throw store.failure('unknown-action')
        port.postMessage({ ok: true, protocol: 1, maxOperationMs: store.MAX_OPERATION_MS, ...result })
        await collect()
      } catch (error) {
        port.postMessage({ ok: false, protocol: 1, code: error.code ?? 'cache-failed', error: error.message })
        await collect().catch(() => undefined)
      }
    })())
  })
  const isAppNavigation = (path) => !path.startsWith('/api/') && !path.startsWith('/site-agent/')
    && !path.startsWith('/newsletter/') && !path.startsWith('/contact/')
    && (path === '/index.html' || !path.split('/').at(-1).includes('.'))
  const escape = (text) => String(text).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
  const unavailable = (request) => {
    const catalogs = self.nessieNativeAdminCacheCopy
    const language = (request.headers.get('accept-language') ?? 'en-GB').split(',')[0].split(';')[0]
    const copy = catalogs[language] ?? catalogs[language.split('-')[0]] ?? catalogs['en-GB']
    const retry = new URL(request.url)
    retry.searchParams.set('__native_retry', crypto.randomUUID())
    const nonce = crypto.randomUUID()
    return new Response(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">`
      + `<title>Nessie</title><style nonce="${nonce}">:root{color-scheme:light dark}body{margin:0;font:16px system-ui;`
      + `min-height:100vh;display:grid;place-items:center}main{max-width:28rem;padding:24px}a{display:inline-block;`
      + `padding:12px 20px;border:1px solid currentColor;border-radius:8px;color:inherit}</style></head>`
      + `<body><main><h1>${escape(copy.title)}</h1><p>${escape(copy.description)}</p>`
      + `<a href="${escape(retry.href)}">${escape(copy.retry)}</a></main></body></html>`, {
        status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'` },
      })
  }
  const repairMetadata = async (clientId) => {
    const selected = await store.state()
    const version = selected.selected ?? selected.active
    if (!version) return null
    await perform({ id: crypto.randomUUID(), owner: clientId, kind: 'seed', version,
      expectedGeneration: selected.generation, deadline: Date.now() + store.MAX_OPERATION_MS })
    return store.pinNavigation(clientId)
  }
  self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== self.location.origin) return
    const navigation = request.mode === 'navigate' && isAppNavigation(url.pathname)
    if (!navigation && (url.pathname.startsWith('/api/') || url.pathname === '/.nessie-native-admin-version.json'
      || url.pathname.startsWith('/.nessie-native-admin/') || url.pathname.endsWith('sw.js')
      || url.pathname.startsWith('/native-admin-cache-'))) return
    event.respondWith((async () => {
      let release = navigation ? await store.pinNavigation(event.resultingClientId) : await store.pinnedRelease(event.clientId)
      if (!release && navigation && ((await store.state()).selected || (await store.state()).active)) {
        try { release = await repairMetadata(event.resultingClientId) } catch { return unavailable(request) }
      }
      if (!release) return fetch(request)
      const path = navigation ? '/index.html' : url.pathname
      if (!release.files.includes(path)) {
        if (path.startsWith('/admin-assets/')) return new Response('File is outside the accepted release', { status: 503 })
        return fetch(request)
      }
      const cache = await caches.open(release.cacheName)
      let response = await cache.match(path)
      if (response) {
        try { response = await verifiedResponse(release.entries.find((entry) => entry.url === path), response) }
        catch { response = null }
      }
      if (!response) {
        try {
          response = await loadFile(release.entries.find((entry) => entry.url === path), null)
          await cache.put(path, response.clone())
        } catch { return navigation ? unavailable(request) : new Response('Accepted release unavailable', { status: 503 }) }
      }
      return response
    })().catch(() => navigation ? unavailable(request) : fetch(request)))
  })
})()

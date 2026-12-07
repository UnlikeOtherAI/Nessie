/* Native admin bytes are immutable; the store owns every activation and retirement. */
(() => {
  const store = self.nessieNativeAdminStore
  const controller = self.createNessieNativeAdminCacheController(() =>
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
  const { collect, perform, loadFile, verifiedResponse, isAppNavigation } = controller
  self.addEventListener('message', (event) => {
    const message = event.data
    const port = event.ports?.[0]
    if (message?.type !== 'nessie.native-admin-cache' || !port || !event.source?.id) return
    event.waitUntil((async () => {
      try {
        const result = await controller.command(message, event.source)
        port.postMessage({ ok: true, protocol: 1, maxOperationMs: store.MAX_OPERATION_MS, ...result })
        await collect()
      } catch (error) {
        port.postMessage({ ok: false, protocol: 1, code: error.code ?? 'cache-failed', error: error.message })
        await collect().catch(() => undefined)
      }
    })())
  })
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
  // Cross-origin <img> responses are opaque: a rate-limit page looks like a
  // picture to the worker. Persist the response only after the tile decodes it.
  const pictureCache = 'nessie-public-team-pictures-v1'
  const pictureLimit = 32
  const pendingPictures = new Map()
  const pictureKey = (clientId, url) => JSON.stringify([clientId, url])
  let pictureWrite = Promise.resolve()
  self.addEventListener('message', (event) => {
    if (event.data?.type !== 'nessie.team-picture.loaded' || !event.source?.id) return
    const url = event.data.url
    const key = pictureKey(event.source.id, url)
    const response = pendingPictures.get(key)
    if (!response) return
    pendingPictures.delete(key)
    pictureWrite = pictureWrite.then(async () => {
      const cache = await caches.open(pictureCache)
      const keys = await cache.keys()
      for (const oldest of keys.slice(0, Math.max(0, keys.length + 1 - pictureLimit))) {
        await cache.delete(oldest)
      }
      await cache.put(url, response)
    }).catch(() => undefined)
    event.waitUntil(pictureWrite)
  })
  const readPicture = async (request, clientId) => {
    const cached = await caches.match(request.url, { cacheName: pictureCache }).catch(() => undefined)
    if (cached) return cached
    // The HTTP cache can already have the picture from before this worker
    // took control, or survive eviction of the CacheStorage entry.
    const fresh = await fetch(request, { cache: 'force-cache', credentials: 'omit' })
    const key = pictureKey(clientId, request.url)
    if (pendingPictures.size >= pictureLimit) pendingPictures.delete(pendingPictures.keys().next().value)
    const copy = fresh.clone()
    pendingPictures.set(key, copy)
    setTimeout(() => {
      if (pendingPictures.get(key) === copy) pendingPictures.delete(key)
    }, 30_000)
    return fresh
  }
  self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    // Directory pictures are public images with a content version in the URL.
    // Keep them out of the immutable admin bundle and never send credentials.
    if (request.method === 'GET' && request.destination === 'image' && request.mode === 'no-cors'
      && url.origin !== self.location.origin && /^https?:$/.test(url.protocol)
      && /^\/teams\/[^/]+\/avatar$/.test(url.pathname) && url.searchParams.get('size') === '128'
      && /^[0-9a-f]{64}$/.test(url.searchParams.get('v') ?? '')
      && [...url.searchParams.keys()].every(key => key === 'size' || key === 'v')) {
      event.respondWith(readPicture(request, event.clientId))
      return
    }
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

import { installReleaseDOM } from './release-dom.mjs'
import { prepareReleaseFrame, serializeReleaseDocument } from './release-frame.mjs'
import { linkReleaseModule, rewriteLinkedSpecifiers } from './release-modules.mjs'

const JS_PATH = /\.m?js$/
const CSS_URL_RE = /url\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^)]*?))\s*\)/g
const LINKED_CACHE_SUFFIX = '-linked-v2'

export const collectCssUrls = (source, base, resolve) => {
  const targets = []
  CSS_URL_RE.lastIndex = 0
  let match
  while ((match = CSS_URL_RE.exec(source))) {
    const target = resolve(match[1] ?? match[2] ?? match[3], base)
    if (target) targets.push(target)
  }
  return targets
}

export const collectHtmlBootPaths = (rawHtml, resolve) => {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html')
  const moduleEntries = []
  const styleEntries = []
  const assetEntries = []
  for (const node of doc.querySelectorAll('[src],link[href],[style]')) {
    if (node.hasAttribute('style')) {
      assetEntries.push(...collectCssUrls(node.getAttribute('style') ?? '', '/index.html', resolve))
    }
    const key = node.hasAttribute('src') ? 'src' : 'href'
    const raw = node.getAttribute(key)
    const path = resolve(raw)
    if (!path) continue
    if (node.tagName === 'SCRIPT' && node.type === 'module') {
      moduleEntries.push(path)
    } else if (node.tagName === 'LINK' && node.rel === 'modulepreload') {
      moduleEntries.push(path)
    } else if (node.tagName === 'LINK' && node.rel === 'stylesheet') {
      styleEntries.push(path)
    } else {
      assetEntries.push(path)
    }
  }
  for (const styleNode of doc.querySelectorAll('style')) {
    assetEntries.push(...collectCssUrls(styleNode.textContent ?? '', '/index.html', resolve))
  }
  return { moduleEntries, styleEntries, assetEntries }
}

export const createLinkedModuleLoader = ({ cacheName, manifestPaths, origin = location.origin, loadFile }) => {
  const cache = new Map()
  const inFlight = new Map()
  const resolve = (value, base = '/index.html') => {
    if (typeof value !== 'string' || !value || value.trim() !== value || /^[?#]/.test(value)) return null
    try {
      const url = new URL(value, new URL(base, origin))
      return url.origin === origin && manifestPaths.has(url.pathname) ? url.pathname : null
    } catch { return null }
  }
  const moduleId = path => new URL(path, origin).href
  const decoder = new TextDecoder()
  let linkedCachePromise = null
  const openLinkedCache = () => {
    if (typeof caches === 'undefined' || !cacheName) return Promise.resolve(null)
    linkedCachePromise ??= caches.open(cacheName + LINKED_CACHE_SUFFIX).catch(() => null)
    return linkedCachePromise
  }

  return (path) => {
    const existing = cache.get(path)
    if (existing) return Promise.resolve(existing)
    const pending = inFlight.get(path)
    if (pending) return pending
    const work = (async () => {
      const linkedCache = await openLinkedCache()
      if (linkedCache) {
        const cached = await linkedCache.match(path).catch(() => undefined)
        if (cached) {
          try {
            const source = await cached.text()
            const specifiersHeader = cached.headers.get('x-nessie-specifiers')
            if (typeof specifiersHeader === 'string') {
              const specifiers = JSON.parse(specifiersHeader)
              const dependencies = [...new Set(specifiers.map(item => item[2]))]
              const record = { source, dependencies, specifiers }
              cache.set(path, record)
              return record
            }
          } catch {}
        }
      }
      const file = await loadFile(path)
      const linked = linkReleaseModule(decoder.decode(file.bytes), path, resolve, moduleId)
      cache.set(path, linked)
      if (linkedCache) {
        void linkedCache.put(path, new Response(linked.source, {
          headers: {
            'content-type': 'text/javascript',
            'cache-control': 'no-store',
            'x-nessie-specifiers': JSON.stringify(linked.specifiers),
          },
        })).catch(() => undefined)
      }
      return linked
    })().finally(() => { inFlight.delete(path) })
    inFlight.set(path, work)
    return work
  }
}

export const loadLinkedModuleSources = async (files, cacheName, origin = location.origin) => {
  const linkedSources = new Map()
  if (typeof caches === 'undefined' || !cacheName) return linkedSources
  const fileMap = new Map(files.map(file => [file.path, file]))
  const moduleFiles = files.filter(file => JS_PATH.test(file.path))
  if (!moduleFiles.length) return linkedSources
  const loader = createLinkedModuleLoader({
    cacheName,
    manifestPaths: new Set(fileMap.keys()),
    origin,
    loadFile: async path => fileMap.get(path),
  })
  const remaining = [...moduleFiles]
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (remaining.length) {
      const file = remaining.shift()
      linkedSources.set(file.path, await loader(file.path))
    }
  }))
  return linkedSources
}

/** Receives verified bytes from the accepted release, never API responses or a newer deployment. */
export const createReleaseResources = (files, origin = location.origin, linkedSources = null, options = null) => {
  if (HTMLScriptElement.supports?.('importmap') !== true) throw new Error('Native admin cache requires iOS 16.4 or later')
  const imports = {}
  const bootImportMapped = new Set()
  const lazyModuleUrls = new Map()
  const moduleSources = new Map()
  const linkedCache = new Map()
  const resources = new Map(files.map(file => [file.path, file]))
  const manifestPaths = options?.manifestPaths ?? new Set(resources.keys())
  const loadFile = options?.loadFile ?? null
  const loadLinked = options?.loadLinked ?? null
  const cacheName = options?.cacheName ?? null
  const urls = new Map()
  const paths = new Map()
  const temporary = new Set()
  const inFlightFiles = new Map()
  const inFlightModules = new Map()
  const decoder = new TextDecoder()

  if (linkedSources) {
    for (const [path, value] of linkedSources) {
      if (typeof value === 'string') {
        linkedCache.set(path, { source: value, dependencies: [], specifiers: [] })
      } else if (value && typeof value.source === 'string') {
        linkedCache.set(path, value)
      }
    }
  }

  const resolve = (value, base = '/index.html') => {
    if (typeof value !== 'string' || !value || value.trim() !== value || /^[?#]/.test(value)) return null
    try {
      const blobPath = paths.get(value.split(/[?#]/)[0])
      if (blobPath) return blobPath
      const url = new URL(value, new URL(base, origin))
      return url.origin === origin && manifestPaths.has(url.pathname) ? url.pathname : null
    } catch { return null }
  }
  const moduleId = path => new URL(path, origin).href
  const blob = (source, type) => {
    const url = URL.createObjectURL(new Blob([source], { type }))
    temporary.add(url)
    return url
  }
  const remember = (path, source, type) => {
    const url = blob(source, type)
    urls.set(path, url); paths.set(url, path)
    return url
  }

  const ensureFile = async (path) => {
    const existing = resources.get(path)
    if (existing) return existing
    if (!loadFile || !manifestPaths.has(path)) throw new Error('Release resource unavailable: ' + path)
    let pending = inFlightFiles.get(path)
    if (!pending) {
      pending = Promise.resolve(loadFile(path)).then(file => {
        resources.set(path, file)
        return file
      }).finally(() => { inFlightFiles.delete(path) })
      inFlightFiles.set(path, pending)
    }
    return pending
  }

  const css = (source, base = '/index.html', ancestors = new Set()) => source.replace(
    CSS_URL_RE,
    (match, quoted, single, bare) => {
      const value = quoted ?? single ?? bare
      const target = resolve(value, base)
      if (!target) return match
      if (target.endsWith('.css') && !urls.has(target)) style(target, ancestors)
      else if (!urls.has(target) && resources.has(target)) {
        const file = resources.get(target)
        remember(target, file.bytes, file.type)
      }
      const url = urls.get(target)
      if (!url) throw new Error('Unlinked stylesheet resource: ' + target)
      const fragment = new URL(value, new URL(base, origin)).hash
      return 'url(' + JSON.stringify(url + fragment) + ')'
    })

  const style = (path, ancestors = new Set()) => {
    if (urls.has(path)) return urls.get(path)
    if (ancestors.has(path)) throw new Error('Circular stylesheet import')
    const file = resources.get(path)
    if (!file) throw new Error('Unloaded stylesheet resource: ' + path)
    return remember(path, css(decoder.decode(file.bytes), path, new Set([...ancestors, path])), 'text/css')
  }

  const ensureStyleDeps = async (path, seen = new Set()) => {
    if (urls.has(path) || seen.has(path)) return
    seen.add(path)
    const file = await ensureFile(path)
    const deps = collectCssUrls(decoder.decode(file.bytes), path, resolve)
    await Promise.all(deps.map(dep => dep.endsWith('.css') ? ensureStyleDeps(dep, seen) : ensureFile(dep)))
    style(path)
  }

  const ensureAssetSync = (path) => {
    if (urls.has(path)) return urls.get(path)
    if (!resources.has(path)) return null
    if (path.endsWith('.css')) return style(path)
    const file = resources.get(path)
    return remember(path, file.bytes, file.type)
  }

  const assetURL = value => {
    const path = resolve(value)
    if (!path) return value
    const url = ensureAssetSync(path)
    return url ? url + new URL(value, origin).hash : value
  }

  const hasPendingAsset = value => {
    const path = resolve(value)
    return Boolean(path && !urls.has(path) && !resources.has(path))
  }

  const ensureAssetURL = async (value) => {
    const path = resolve(value)
    if (!path) return value
    if (!urls.has(path)) {
      if (path.endsWith('.css')) await ensureStyleDeps(path)
      else {
        const file = await ensureFile(path)
        if (!urls.has(path)) remember(path, file.bytes, file.type)
      }
    }
    return urls.get(path) + new URL(value, origin).hash
  }

  const hasPendingCss = (source, base = '/index.html') =>
    collectCssUrls(source, base, resolve).some(target => !urls.has(target) && !resources.has(target))

  const ensureCss = async (source, base = '/index.html') => {
    const deps = collectCssUrls(source, base, resolve)
    await Promise.all(deps.map(dep => dep.endsWith('.css') ? ensureStyleDeps(dep) : ensureFile(dep)))
    return css(source, base)
  }

  const hasPendingHtml = (raw) => {
    const boot = collectHtmlBootPaths(raw, resolve)
    const all = [...boot.moduleEntries, ...boot.styleEntries, ...boot.assetEntries]
    return all.some(target => !urls.has(target) && !resources.has(target))
  }

  const ensureHtml = async (raw, main = false) => {
    const boot = collectHtmlBootPaths(raw, resolve)
    await Promise.all([
      ...boot.styleEntries.map(dep => ensureStyleDeps(dep)),
      ...boot.assetEntries.map(dep => ensureFile(dep)),
      ...boot.moduleEntries.map(dep => ensureFile(dep)),
    ])
    return html(raw, main)
  }

  const fetchResource = async (networkFetch, input, options) => {
    const method = options?.method ?? (input instanceof Request ? input.method : 'GET')
    const path = /^(GET|HEAD)$/i.test(method) && resolve(input instanceof Request ? input.url : String(input))
    if (!path) return networkFetch(input, options)
    const signal = options?.signal ?? (input instanceof Request ? input.signal : null)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const file = await ensureFile(path)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const response = new Response(method.toUpperCase() === 'HEAD' ? null : file.bytes,
      { headers: { 'content-type': file.type, 'cache-control': 'no-store' } })
    Object.defineProperty(response, 'url', { value: new URL(path, origin).href })
    return response
  }

  const getLinkedSync = (path) => {
    const cached = linkedCache.get(path)
    if (cached) return cached
    const file = resources.get(path)
    if (!file) throw new Error('Unloaded module resource: ' + path)
    const linked = linkReleaseModule(decoder.decode(file.bytes), path, resolve, moduleId)
    linkedCache.set(path, linked)
    return linked
  }

  const getLinkedAsync = async (path) => {
    const cached = linkedCache.get(path)
    if (cached) return cached
    if (loadLinked) {
      const linked = await loadLinked(path)
      linkedCache.set(path, linked)
      return linked
    }
    await ensureFile(path)
    return getLinkedSync(path)
  }

  const materializeBootModules = (entryPaths) => {
    const queue = [...entryPaths]
    const visited = new Set()
    while (queue.length) {
      const path = queue.shift()
      if (!path || visited.has(path) || !JS_PATH.test(path)) continue
      visited.add(path)
      const linked = getLinkedSync(path)
      moduleSources.set(path, linked.source)
      const url = remember(path, linked.source, 'text/javascript')
      imports[moduleId(path)] = url
      bootImportMapped.add(path)
      for (const dep of linked.dependencies) {
        if (!visited.has(dep) && JS_PATH.test(dep)) queue.push(dep)
      }
    }
  }

  const injectImportMap = (extraImports) => {
    const script = document.createElement('script')
    script.type = 'importmap'
    const policy = globalThis.__nessieNativeAdminCachePolicy
    if (policy?.nonce) script.nonce = policy.nonce
    script.textContent = JSON.stringify({ imports: extraImports }).replaceAll('<', '\\u003c')
    document.head.appendChild(script)
  }

  const ensureLazyModule = async (entryPath) => {
    const existing = imports[moduleId(entryPath)] ?? lazyModuleUrls.get(entryPath)
    if (existing) return existing
    const pending = inFlightModules.get(entryPath)
    if (pending) return pending
    const work = (async () => {
      // 1. Collect all unmaterialized transitive static dependencies concurrently.
      const subgraph = new Map()
      const frontier = [entryPath]
      const seen = new Set()
      while (frontier.length) {
        const batch = frontier.splice(0, 16).filter(p => !seen.has(p) && !bootImportMapped.has(p) && !lazyModuleUrls.has(p))
        for (const p of batch) seen.add(p)
        if (!batch.length) continue
        const loaded = await Promise.all(batch.map(async p => [p, await getLinkedAsync(p)]))
        for (const [p, linked] of loaded) {
          subgraph.set(p, linked)
          for (const dep of linked.dependencies) {
            if (!seen.has(dep) && !bootImportMapped.has(dep) && !lazyModuleUrls.has(dep) && JS_PATH.test(dep)) {
              frontier.push(dep)
            }
          }
        }
      }
      if (!subgraph.size) return imports[moduleId(entryPath)] ?? lazyModuleUrls.get(entryPath)

      // 2. Detect cycles inside this lazy subgraph via Tarjan / DFS post-order.
      const state = new Map() // 1 = visiting, 2 = done
      const order = []
      const cyclic = new Set()
      const stack = []
      const dfs = (node) => {
        state.set(node, 1)
        stack.push(node)
        const linked = subgraph.get(node)
        if (linked) {
          for (const dep of linked.dependencies) {
            if (!subgraph.has(dep)) continue
            const st = state.get(dep)
            if (st === 1) {
              for (let i = stack.indexOf(dep); i < stack.length; i++) cyclic.add(stack[i])
            } else if (!st) {
              dfs(dep)
            }
          }
        }
        stack.pop()
        state.set(node, 2)
        order.push(node)
      }
      for (const node of subgraph.keys()) {
        if (!state.get(node)) dfs(node)
      }

      // 3. Materialize acyclic nodes bottom-up by rewriting non-importmapped specifiers to singleton blob URLs.
      //    If any node is part of a lazy static cycle, materialize it with canonical moduleId specifiers and
      //    register the cyclic nodes in an appended importmap.
      const extraImportMap = {}
      for (const node of order) {
        if (bootImportMapped.has(node) || lazyModuleUrls.has(node)) continue
        const linked = subgraph.get(node)
        if (!linked) continue
        const source = rewriteLinkedSpecifiers(linked.source, linked.specifiers, target => {
          if (bootImportMapped.has(target) || cyclic.has(target)) return null
          return lazyModuleUrls.get(target) ?? imports[moduleId(target)] ?? null
        })
        moduleSources.set(node, source)
        const url = remember(node, source, 'text/javascript')
        lazyModuleUrls.set(node, url)
        if (cyclic.has(node)) {
          imports[moduleId(node)] = url
          bootImportMapped.add(node)
          extraImportMap[moduleId(node)] = url
        }
      }
      if (Object.keys(extraImportMap).length) injectImportMap(extraImportMap)
      return imports[moduleId(entryPath)] ?? lazyModuleUrls.get(entryPath)
    })().finally(() => { inFlightModules.delete(entryPath) })
    inFlightModules.set(entryPath, work)
    return work
  }

  const importModule = async (value, base, options) => {
    if (options && Object.keys(options).length) throw new Error('Native release modules must be compiled JavaScript')
    const path = resolve(value, base)
    let target = new URL(value, new URL(base, origin)).href
    if (path) {
      const query = new URL(target).search
      const url = await ensureLazyModule(path)
      target = query && moduleSources.has(path) ? blob(moduleSources.get(path), 'text/javascript') : url
    }
    return import(/* @vite-ignore */ target)
  }

  const meta = path => ({ url: moduleId(path), resolve: value => new URL(value, moduleId(path)).href })

  const workerModules = new Map()
  const workerModuleSync = (path, ancestors = new Set()) => {
    if (workerModules.has(path)) return workerModules.get(path)
    if (ancestors.has(path)) throw new Error('Worker static imports must be bundled without cycles')
    const chain = new Set([...ancestors, path])
    const file = resources.get(path)
    if (!file) return null
    const linked = linkReleaseModule(decoder.decode(file.bytes), path, resolve,
      dependency => {
        const depUrl = workerModuleSync(dependency, chain)
        if (!depUrl) throw new Error('Unloaded worker dependency: ' + dependency)
        return depUrl
      })
    const url = blob(linked.source, 'text/javascript')
    workerModules.set(path, url)
    return url
  }

  const ensureWorkerModule = async (path, ancestors = new Set()) => {
    if (workerModules.has(path)) return workerModules.get(path)
    if (ancestors.has(path)) throw new Error('Worker static imports must be bundled without cycles')
    const chain = new Set([...ancestors, path])
    const file = await ensureFile(path)
    const raw = decoder.decode(file.bytes)
    // Discover static dependencies first so every dependency is loaded into `resources` before sync rewrite.
    const probe = linkReleaseModule(raw, path, resolve, moduleId)
    await Promise.all(probe.dependencies.map(dep => ensureWorkerModule(dep, chain)))
    return workerModuleSync(path, ancestors)
  }

  const buildWorkerBootstrap = (moduleUrl, options) => {
    const entries = JSON.stringify(Object.fromEntries(urls))
    const manifestList = JSON.stringify([...manifestPaths])
    const runtime = 'const nativeFetch=globalThis.fetch.bind(globalThis), files=' + entries
      + ', manifest=new Set(' + manifestList + '), cacheName=' + JSON.stringify(cacheName)
      + ', origin=' + JSON.stringify(origin) + ';'
      + 'globalThis.fetch=async(input,options)=>{const u=new URL(typeof input==="string"?input:input.url,origin);'
      + 'if(u.origin!==origin||!manifest.has(u.pathname))return nativeFetch(input,options);'
      + 'const asset=files[u.pathname];if(asset){const result=await nativeFetch(asset,options);Object.defineProperty(result,"url",{value:u.href});return result;}'
      + 'if(cacheName&&typeof caches!=="undefined"){const c=await caches.open(cacheName);const m=await c.match(u.pathname);if(m){const r=new Response(m.body,{headers:m.headers});Object.defineProperty(r,"url",{value:u.href});return r;}}'
      + 'return nativeFetch(input,options);};'
      + 'globalThis.__nessieRelease={meta:p=>({url:new URL(p,origin).href}),import:(v,b)=>import(files[new URL(v,new URL(b,origin)).pathname]||new URL(v,new URL(b,origin)).href)};'
    const boot = options?.type === 'module'
      ? 'import(' + JSON.stringify(moduleUrl) + ');'
      : 'importScripts(' + JSON.stringify(moduleUrl) + ');'
    return blob(runtime + boot, 'text/javascript')
  }

  const workerURL = (value, options) => {
    const path = resolve(String(value))
    if (!path || !JS_PATH.test(path)) return value
    try {
      const module = workerModuleSync(path)
      if (module) return buildWorkerBootstrap(module, options)
    } catch {}
    // Async-backed lazy worker: start immediately with a BroadcastChannel bootstrap that waits for
    // the verified module blob (~2ms from CacheStorage) and replays any early messages.
    const channelId = 'nessie-worker-' + crypto.randomUUID()
    const ch = new BroadcastChannel(channelId)
    void ensureWorkerModule(path).then(moduleUrl => {
      ch.postMessage({ url: buildWorkerBootstrap(moduleUrl, options) })
      ch.close()
    }, error => {
      ch.postMessage({ error: String(error?.message ?? error) })
      ch.close()
    })
    const isModule = options?.type === 'module'
    const shim = isModule
      ? `const q=[],on=e=>q.push(e);self.addEventListener("message",on);const ch=new BroadcastChannel(${JSON.stringify(channelId)});`
        + `ch.onmessage=async e=>{ch.close();if(e.data.error)throw new Error(e.data.error);await import(e.data.url);`
        + `self.removeEventListener("message",on);for(const m of q)self.dispatchEvent(new MessageEvent("message",{data:m.data,ports:m.ports}));};`
      : `const q=[],on=e=>q.push(e);self.addEventListener("message",on);const ch=new BroadcastChannel(${JSON.stringify(channelId)});`
        + `ch.onmessage=e=>{ch.close();if(e.data.error)throw new Error(e.data.error);importScripts(e.data.url);`
        + `self.removeEventListener("message",on);for(const m of q)self.dispatchEvent(new MessageEvent("message",{data:m.data,ports:m.ports}));};`
    return blob(shim, 'text/javascript')
  }

  const html = (raw, main = true) => {
    const doc = new DOMParser().parseFromString(raw, 'text/html')
    if (!main) prepareReleaseFrame(doc, resources, resolve)
    const bootModuleEntries = []
    for (const node of doc.querySelectorAll('[src],link[href],[style]')) {
      if (node.hasAttribute('style')) node.setAttribute('style', css(node.getAttribute('style')))
      const key = node.hasAttribute('src') ? 'src' : 'href'
      const path = resolve(node.getAttribute(key))
      if (!path) continue
      if (node.tagName === 'LINK' && node.rel === 'modulepreload') {
        bootModuleEntries.push(path)
        node.remove()
        continue
      }
      if (node.tagName === 'SCRIPT' && node.type === 'module') {
        bootModuleEntries.push(path)
        continue
      }
      node.setAttribute(key, assetURL(node.getAttribute(key)))
      node.removeAttribute('integrity')
    }
    if (main && bootModuleEntries.length) materializeBootModules(bootModuleEntries)
    for (const node of doc.querySelectorAll('script[type="module"][src]')) {
      const path = resolve(node.getAttribute('src'))
      if (path && imports[moduleId(path)]) node.setAttribute('src', imports[moduleId(path)])
    }
    for (const styleNode of doc.querySelectorAll('style')) styleNode.textContent = css(styleNode.textContent)
    let importMap = ''
    if (main) {
      const policy = globalThis.__nessieNativeAdminCachePolicy
      if (policy) {
        if (!/^[a-zA-Z0-9-]{1,80}$/.test(policy.nonce)) throw new Error('Invalid native cache nonce')
        const metaNode = doc.createElement('meta')
        metaNode.httpEquiv = 'Content-Security-Policy'; metaNode.content = policy.csp
        doc.head.prepend(metaNode)
      }
      // DOM nonce hiding must not erase the nonce when serializing the new document.
      const marker = doc.createComment('nessie-native-import-map')
      doc.head.insertBefore(marker, policy ? doc.head.firstChild.nextSibling : doc.head.firstChild)
      importMap = '<script type="importmap"' + (policy ? ' nonce="' + policy.nonce + '"' : '') + '>'
        + JSON.stringify({ imports }).replaceAll('<', '\\u003c') + '</script>'
    }
    return '<!doctype html>' + serializeReleaseDocument(doc).replace('<!--nessie-native-import-map-->', importMap)
  }

  return {
    resources, urls, resolve, assetURL, hasPendingAsset, ensureAssetURL,
    css, hasPendingCss, ensureCss, hasPendingHtml, ensureHtml,
    fetchResource, workerURL, html, import: importModule, meta,
    dispose: () => { for (const url of temporary) URL.revokeObjectURL(url) },
  }
}

export const installReleaseResources = release => {
  Object.defineProperty(globalThis, '__nessieRelease', { value: release, configurable: true })
  const networkFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input, options) => release.fetchResource(networkFetch, input, options)
  const NativeWorker = globalThis.Worker
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) { super(release.workerURL(url, options), options) }
  }
  installReleaseDOM(release)
}

import { installReleaseDOM } from './release-dom.mjs'
import { prepareReleaseFrame, serializeReleaseDocument } from './release-frame.mjs'
import { linkReleaseModule } from './release-modules.mjs'

export const loadLinkedModuleSources = async (files, cacheName, origin = location.origin, prefetched = null) => {
  const linkedSources = new Map()
  if (typeof caches === 'undefined' || !cacheName) return linkedSources
  const filePaths = new Set(files.map(file => file.path))
  const moduleFiles = files.filter(file => /\.m?js$/.test(file.path))
  if (!moduleFiles.length) return linkedSources
  const resolve = (value, base = '/index.html') => {
    if (typeof value !== 'string' || !value || value.trim() !== value || /^[?#]/.test(value)) return null
    try {
      const url = new URL(value, new URL(base, origin))
      return url.origin === origin && filePaths.has(url.pathname) ? url.pathname : null
    } catch { return null }
  }
  const moduleId = path => new URL(path, origin).href
  const linkedCache = await caches.open(cacheName + '-linked-v1')
  const decoder = new TextDecoder()
  const remaining = [...moduleFiles]
  const writes = []
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (remaining.length) {
      const file = remaining.shift()
      let source = prefetched?.get(file.path)
      if (typeof source !== 'string') {
        const cached = await linkedCache.match(file.path).catch(() => undefined)
        if (cached) {
          try { source = await cached.text() } catch {}
        }
      }
      if (typeof source !== 'string') {
        source = linkReleaseModule(decoder.decode(file.bytes), file.path, resolve, moduleId).source
        writes.push(linkedCache.put(file.path, new Response(source, {
          headers: { 'content-type': 'text/javascript', 'cache-control': 'no-store' },
        })).catch(() => undefined))
      }
      linkedSources.set(file.path, source)
    }
  }))
  if (writes.length) void Promise.allSettled(writes)
  return linkedSources
}

/** Receives verified bytes from the accepted release, never API responses or a newer deployment. */
export const createReleaseResources = (files, origin = location.origin, linkedSources = null) => {
  if (HTMLScriptElement.supports?.('importmap') !== true) throw new Error('Native admin cache requires iOS 16.4 or later')
  const imports = {}
  const moduleSources = new Map()
  const resources = new Map(files.map(file => [file.path, file]))
  const urls = new Map()
  const paths = new Map()
  const temporary = new Set()
  const resolve = (value, base = '/index.html') => {
    if (typeof value !== 'string' || !value || value.trim() !== value || /^[?#]/.test(value)) return null
    try {
      const blobPath = paths.get(value.split(/[?#]/)[0])
      if (blobPath) return blobPath
      const url = new URL(value, new URL(base, origin))
      return url.origin === origin && resources.has(url.pathname) ? url.pathname : null
    } catch { return null }
  }
  const blob = (source, type) => {
    const url = URL.createObjectURL(new Blob([source], {type}))
    temporary.add(url)
    return url
  }
  const remember = (path, source, type) => {
    const url = blob(source, type)
    urls.set(path, url); paths.set(url, path)
    return url
  }
  for (const [path, file] of resources) {
    if (!path.endsWith('.css') && !path.endsWith('.html') && !/\.m?js$/.test(path)) remember(path, file.bytes, file.type)
  }
  const css = (source, base = '/index.html', ancestors = new Set()) => source.replace(
    /url\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^)]*?))\s*\)/g,
    (match, quoted, single, bare) => {
      const value = quoted ?? single ?? bare
      const target = resolve(value, base)
      if (!target) return match
      if (target.endsWith('.css') && !urls.has(target)) style(target, ancestors)
      const url = urls.get(target)
      if (!url) throw new Error('Unlinked stylesheet resource: ' + target)
      const fragment = new URL(value, new URL(base, origin)).hash
      return 'url(' + JSON.stringify(url + fragment) + ')'
    })
  const style = (path, ancestors = new Set()) => {
    if (urls.has(path)) return urls.get(path)
    if (ancestors.has(path)) throw new Error('Circular stylesheet import')
    const file = resources.get(path)
    return remember(path, css(new TextDecoder().decode(file.bytes), path, new Set([...ancestors, path])), 'text/css')
  }
  for (const path of resources.keys()) if (path.endsWith('.css')) style(path)
  const assetURL = value => {
    const path = resolve(value)
    return path && urls.has(path) ? urls.get(path) + new URL(value, origin).hash : value
  }
  const fetchResource = async (networkFetch, input, options) => {
    const method = options?.method ?? (input instanceof Request ? input.method : 'GET')
    const path = /^(GET|HEAD)$/i.test(method) && resolve(input instanceof Request ? input.url : String(input))
    if (!path) return networkFetch(input, options)
    const signal = options?.signal ?? (input instanceof Request ? input.signal : null)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const file = resources.get(path)
    const response = new Response(method.toUpperCase() === 'HEAD' ? null : file.bytes,
      {headers:{'content-type':file.type, 'cache-control':'no-store'}})
    Object.defineProperty(response, 'url', {value:new URL(path, origin).href})
    return response
  }
  const moduleId = path => new URL(path, origin).href
  const decoder = new TextDecoder()
  for (const [path, file] of resources) {
    if (!/\.m?js$/.test(path)) continue
    const source = linkedSources?.get(path)
      ?? linkReleaseModule(decoder.decode(file.bytes), path, resolve, moduleId).source
    moduleSources.set(path, source)
    imports[moduleId(path)] = remember(path, source, 'text/javascript')
  }
  const rawURLs = Object.fromEntries(urls)
  const importModule = (value, base, options) => {
    const path = resolve(value, base)
    let target = new URL(value, new URL(base, origin)).href
    if (path) {
      const query = new URL(target).search
      target = query && moduleSources.has(path) ? blob(moduleSources.get(path), 'text/javascript') : imports[moduleId(path)]
    }
    if (options && Object.keys(options).length) throw new Error('Native release modules must be compiled JavaScript')
    return import(/* @vite-ignore */ target)
  }
  const meta = path => ({url:moduleId(path), resolve:value=>new URL(value, moduleId(path)).href})
  const workerModules = new Map()
  const workerModule = (path, ancestors = new Set()) => {
    if (workerModules.has(path)) return workerModules.get(path)
    if (ancestors.has(path)) throw new Error('Worker static imports must be bundled without cycles')
    const chain = new Set([...ancestors, path])
    const file = resources.get(path)
    const linked = linkReleaseModule(new TextDecoder().decode(file.bytes), path, resolve,
      dependency => workerModule(dependency, chain))
    const url = blob(linked.source, 'text/javascript')
    workerModules.set(path, url)
    return url
  }
  const workerURL = (value, options) => {
    const path = resolve(String(value))
    if (!path || !/\.m?js$/.test(path)) return value
    const module = workerModule(path)
    const entries = JSON.stringify(rawURLs)
    const runtime = 'const nativeFetch=globalThis.fetch.bind(globalThis), files=' + entries + ', origin=' + JSON.stringify(origin) + ';'
      + 'globalThis.fetch=async(input,options)=>{const u=new URL(typeof input==="string"?input:input.url,origin);'
      + 'const asset=u.origin===origin&&files[u.pathname];if(!asset)return nativeFetch(input,options);'
      + 'const result=await nativeFetch(asset,options);Object.defineProperty(result,"url",{value:u.href});return result;};'
      + 'globalThis.__nessieRelease={meta:p=>({url:new URL(p,origin).href}),import:(v,b)=>import(files[new URL(v,new URL(b,origin)).pathname]||new URL(v,new URL(b,origin)).href)};'
    const boot = options?.type === 'module'
      ? 'import(' + JSON.stringify(module) + ');'
      : 'importScripts(' + JSON.stringify(module) + ');'
    return blob(runtime + boot, 'text/javascript')
  }
  const html = (raw, main = true) => {
    const document = new DOMParser().parseFromString(raw, 'text/html')
    if (!main) prepareReleaseFrame(document, resources, resolve)
    for (const node of document.querySelectorAll('[src],link[href],[style]')) {
      if (node.hasAttribute('style')) node.setAttribute('style', css(node.getAttribute('style')))
      const key = node.hasAttribute('src') ? 'src' : 'href'
      const path = resolve(node.getAttribute(key))
      if (!path) continue
      if (node.tagName === 'LINK' && node.rel === 'modulepreload') { node.remove(); continue }
      if (node.tagName === 'SCRIPT' && node.type === 'module') {
        node.setAttribute(key, imports[moduleId(path)])
        continue
      }
      node.setAttribute(key, assetURL(node.getAttribute(key)))
      node.removeAttribute('integrity')
    }
    for (const style of document.querySelectorAll('style')) style.textContent = css(style.textContent)
    let importMap = ''
    if (main) {
      const policy = globalThis.__nessieNativeAdminCachePolicy
      if (policy) {
        if (!/^[a-zA-Z0-9-]{1,80}$/.test(policy.nonce)) throw new Error('Invalid native cache nonce')
        const meta = document.createElement('meta')
        meta.httpEquiv = 'Content-Security-Policy'; meta.content = policy.csp
        document.head.prepend(meta)
      }
      // DOM nonce hiding must not erase the nonce when serializing the new document.
      const marker = document.createComment('nessie-native-import-map')
      document.head.insertBefore(marker, policy ? document.head.firstChild.nextSibling : document.head.firstChild)
      importMap = '<script type="importmap"' + (policy ? ' nonce="' + policy.nonce + '"' : '') + '>'
        + JSON.stringify({imports}).replaceAll('<', '\\u003c') + '</script>'
    }
    return '<!doctype html>' + serializeReleaseDocument(document).replace('<!--nessie-native-import-map-->', importMap)
  }
  return {resources, urls, resolve, assetURL, css, fetchResource, workerURL, html, import:importModule, meta,
    dispose:() => { for (const url of temporary) URL.revokeObjectURL(url) }}
}

export const installReleaseResources = release => {
  Object.defineProperty(globalThis, '__nessieRelease', {value:release, configurable:true})
  const networkFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input, options) => release.fetchResource(networkFetch, input, options)
  const NativeWorker = globalThis.Worker
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) { super(release.workerURL(url, options), options) }
  }
  installReleaseDOM(release)
}

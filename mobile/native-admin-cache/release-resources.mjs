import shimSource from 'nessie-module-shim-source'
import { installReleaseDOM } from './release-dom.mjs'
import { linkReleaseModule } from './release-modules.mjs'

/** Receives verified bytes from the accepted release, never API responses or a newer deployment. */
export const createReleaseResources = (files, origin = location.origin) => {
  const nativeModules = HTMLScriptElement.supports?.('importmap') === true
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
    if (!path.endsWith('.css') && !path.endsWith('.html')) remember(path, file.bytes, file.type)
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
  const rawURLs = Object.fromEntries(urls)
  const moduleId = path => new URL(path, origin).href
  if (nativeModules) for (const [path, file] of resources) {
    if (!/\.m?js$/.test(path)) continue
    const linked = linkReleaseModule(new TextDecoder().decode(file.bytes), path, resolve, moduleId)
    moduleSources.set(path, linked.source)
    imports[moduleId(path)] = remember(path, linked.source, 'text/javascript')
  }
  const importModule = (value, base, options) => {
    const path = resolve(value, base)
    let target = new URL(value, new URL(base, origin)).href
    if (path && nativeModules) {
      const query = new URL(target).search
      target = query && moduleSources.has(path) ? blob(moduleSources.get(path), 'text/javascript') : imports[moduleId(path)]
    }
    if (!nativeModules) return globalThis.importShim(target, options)
    if (options && Object.keys(options).length) throw new Error('Native release modules must be compiled JavaScript')
    return import(/* @vite-ignore */ target)
  }
  const meta = path => ({url:moduleId(path), resolve:value=>new URL(value, moduleId(path)).href})
  const shimURL = blob(shimSource, 'text/javascript')
  const workerURL = (value, options) => {
    const path = resolve(String(value))
    if (!path || !/\.m?js$/.test(path)) return value
    const entries = JSON.stringify(rawURLs)
    const runtime = 'const nativeFetch=globalThis.fetch.bind(globalThis), files=' + entries + ', origin=' + JSON.stringify(origin) + ';'
      + 'globalThis.fetch=async(input,options)=>{const u=new URL(typeof input==="string"?input:input.url,origin);'
      + 'const asset=u.origin===origin&&files[u.pathname];if(!asset)return nativeFetch(input,options);'
      + 'const result=await nativeFetch(asset,options);Object.defineProperty(result,"url",{value:u.href});return result;};'
      + 'globalThis.esmsInitOptions={shimMode:true,nativePassthrough:false,fetch:globalThis.fetch};'
    const root = JSON.stringify(new URL(path, origin).href)
    const boot = options?.type === 'module'
      ? 'import(' + JSON.stringify(shimURL) + ').then(()=>importShim(' + root + '));'
      : 'importScripts(' + JSON.stringify(rawURLs[path]) + ');'
    return blob(runtime + boot, 'text/javascript')
  }
  const html = (raw, main = true) => {
    const document = new DOMParser().parseFromString(raw, 'text/html')
    for (const node of document.querySelectorAll('[src],link[href],[style]')) {
      if (node.hasAttribute('style')) node.setAttribute('style', css(node.getAttribute('style')))
      const key = node.hasAttribute('src') ? 'src' : 'href'
      const path = resolve(node.getAttribute(key))
      if (!path) continue
      if (node.tagName === 'LINK' && node.rel === 'modulepreload') { node.remove(); continue }
      if (node.tagName === 'SCRIPT' && node.type === 'module') {
        node.type = nativeModules ? 'module' : 'module-shim'
        if (nativeModules) node.setAttribute(key, imports[moduleId(path)])
        continue
      }
      node.setAttribute(key, assetURL(node.getAttribute(key)))
      node.removeAttribute('integrity')
    }
    for (const style of document.querySelectorAll('style')) style.textContent = css(style.textContent)
    if (main) {
      const script = document.createElement('script')
      if (nativeModules) { script.type = 'importmap'; script.textContent = JSON.stringify({imports}) }
      else script.src = shimURL
      document.head.prepend(script)
    }
    return '<!doctype html>' + document.documentElement.outerHTML
  }
  return {resources, urls, resolve, assetURL, css, fetchResource, workerURL, html, import:importModule, meta,
    moduleType:nativeModules ? 'module' : 'module-shim',
    dispose:() => { for (const url of temporary) URL.revokeObjectURL(url) }}
}

export const installReleaseResources = release => {
  Object.defineProperty(globalThis, '__nessieRelease', {value:release, configurable:true})
  const networkFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input, options) => release.fetchResource(networkFetch, input, options)
  globalThis.esmsInitOptions = {shimMode:true, nativePassthrough:false, fetch:globalThis.fetch}
  const NativeWorker = globalThis.Worker
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) { super(release.workerURL(url, options), options) }
  }
  installReleaseDOM(release)
}

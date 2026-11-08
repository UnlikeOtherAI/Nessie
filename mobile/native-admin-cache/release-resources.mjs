import { linkReleaseModule } from './release-modules.mjs'

const isModule = path => /\.(?:m?js)$/.test(path)
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c')

/** Receives verified bytes from the accepted release, never API responses or a newer deployment. */
export const createReleaseResources = (files, origin = location.origin) => {
  const resources = new Map(files.map(file => [file.path, file]))
  const urls = new Map()
  const paths = new Map()
  const modules = new Map()
  const imports = {}
  const workers = new Map()
  const resolve = (value, base = '/index.html') => {
    if (typeof value !== 'string') return null
    try {
      // Blob query parameters are used by existing PDF runtime/worker retries.
      const blobPath = paths.get(value.split(/[?#]/)[0])
      if (blobPath) return blobPath
      const url = new URL(value, new URL(base, origin))
      return url.origin === origin && resources.has(url.pathname) ? url.pathname : null
    } catch { return null }
  }
  const remember = (path, source, type) => {
    const url = URL.createObjectURL(new Blob([source], { type }))
    urls.set(path, url); paths.set(url, path)
    return url
  }
  const moduleId = path => 'nessie-release:' + path
  for (const [path, file] of resources) {
    if (isModule(path) || path.endsWith('.css') || path.endsWith('.html')) continue
    remember(path, file.bytes, file.type)
  }
  const css = (source, path, chain = new Set()) => source.replace(
    /url\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^)]*?))\s*\)/g,
    (match, quoted, single, bare) => {
      const target = resolve(quoted ?? single ?? bare, path)
      if (!target) return match
      if (target.endsWith('.css') && !urls.has(target)) style(target, chain)
      const url = urls.get(target)
      if (!url) throw new Error('Unlinked stylesheet resource: ' + target)
      return 'url(' + JSON.stringify(url) + ')'
    })
  const style = (path, ancestors = new Set()) => {
    if (urls.has(path)) return urls.get(path)
    if (ancestors.has(path)) throw new Error('Circular stylesheet import')
    const chain = new Set([...ancestors, path])
    const file = resources.get(path)
    return remember(path, css(new TextDecoder().decode(file.bytes), path, chain), 'text/css')
  }
  for (const [path, file] of resources) {
    if (path.endsWith('.css')) style(path)
    if (!isModule(path)) continue
    const linked = linkReleaseModule(new TextDecoder().decode(file.bytes), path, resolve, moduleId)
    modules.set(path, linked)
    imports[moduleId(path)] = remember(path, linked.source, 'text/javascript')
  }
  const asset = value => {
    const path = resolve(value)
    if (!path || !urls.has(path)) throw new Error('Unlinked release resource: ' + value)
    return urls.get(path)
  }
  const meta = path => ({ url: new URL(path, origin).href,
    resolve: value => new URL(value, new URL(path, origin)).href })
  const importModule = (value, base, options) => {
    const path = resolve(value, base)
    return import(/* @vite-ignore */ path ? moduleId(path) : new URL(value, new URL(base, origin)).href, options)
  }
  // Current release workers/worklets are self-contained emitted assets. Compile
  // their static graph to direct Blob imports because workers have no import map.
  const workerModule = (path, ancestors = new Set()) => {
    if (workers.has(path)) return workers.get(path)
    if (ancestors.has(path)) throw new Error('Circular worker module graph: ' + path)
    const chain = new Set([...ancestors, path])
    const file = resources.get(path)
    const linked = linkReleaseModule(new TextDecoder().decode(file.bytes), path, resolve,
      dependency => workerModule(dependency, chain))
    const url = URL.createObjectURL(new Blob([linked.source], { type: 'text/javascript' }))
    workers.set(path, url)
    return url
  }
  const workerURL = (value, options) => {
    const path = resolve(String(value))
    if (!path || !modules.has(path)) return value
    const source = workerModule(path)
    const runtime = 'globalThis.__nessieRelease={'
      + 'asset:p=>(' + json(Object.fromEntries(urls)) + ')[p],'
      + 'meta:p=>({url:new URL(p,' + json(origin) + ').href}),'
      + 'import:(v,b,o)=>import(new URL(v,new URL(b,' + json(origin) + ')).href,o)};'
    const boot = options?.type === 'module' ? 'import(' + json(source) + ')' : 'importScripts(' + json(source) + ')'
    return URL.createObjectURL(new Blob([runtime, boot], { type: 'text/javascript' }))
  }
  const html = raw => {
    const document = new DOMParser().parseFromString(raw, 'text/html')
    const map = document.createElement('script')
    map.type = 'importmap'; map.textContent = json({ imports })
    document.head.prepend(map)
    for (const node of document.querySelectorAll('[src],link[href]')) {
      const key = node.hasAttribute('src') ? 'src' : 'href'
      const path = resolve(node.getAttribute(key))
      if (!path) continue
      if (node.tagName === 'SCRIPT' && node.type === 'module') node.setAttribute(key, imports[moduleId(path)])
      else if (urls.has(path)) node.setAttribute(key, asset(path))
      else if (!path.endsWith('.html')) throw new Error('Unsupported entry resource: ' + path)
      // Integrity was checked against the manifest before linking; transformed
      // scripts have new bytes, so their network SRI no longer describes them.
      node.removeAttribute('integrity')
    }
    return '<!doctype html>' + document.documentElement.outerHTML
  }
  return { resources, urls, resolve, asset, meta, import: importModule, workerURL, html,
    dispose: () => { for (const url of [...urls.values(), ...workers.values()]) URL.revokeObjectURL(url) } }
}

export const installReleaseResources = release => {
  Object.defineProperty(globalThis, '__nessieRelease', { value: release, configurable: true })
  const networkFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = async (input, options) => {
    const method = options?.method ?? (input instanceof Request ? input.method : 'GET')
    const path = /^(GET|HEAD)$/i.test(method) && release.resolve(input instanceof Request ? input.url : String(input))
    if (!path) return networkFetch(input, options)
    const file = release.resources.get(path)
    const response = new Response(method.toUpperCase() === 'HEAD' ? null : file.bytes,
      { headers: { 'content-type': file.type, 'cache-control': 'no-store' } })
    Object.defineProperty(response, 'url', { value: new URL(path, location.origin).href })
    return response
  }
  const NativeWorker = globalThis.Worker
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) { super(release.workerURL(url, options), options) }
  }
}

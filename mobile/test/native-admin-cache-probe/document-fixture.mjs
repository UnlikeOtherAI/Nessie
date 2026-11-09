import { createReleaseResources, installReleaseResources } from '../../native-admin-cache/release-resources.mjs'

const text = value => new TextEncoder().encode(value)
const source = (path, body, type = 'text/javascript') => ({ path, bytes: text(body), type })
const files = [
  source('/frame.js', "parent.postMessage({fixture:'cached-frame-loaded'}, '*')"),
  source('/boot-theme.js', "globalThis.documentProbeBoot = 'classic-before-module'"),
  source('/worklet.js', "registerProcessor('cache-probe', class extends AudioWorkletProcessor {process(){return true;}})"),
  {path:'/empty.wasm', bytes:new Uint8Array([0,97,115,109,1,0,0,0]), type:'application/wasm'},
  source('/assets/main.js', `
    import { marker, cycle } from './dependency.js';
    reportProbe({module:marker, meta:import.meta.url, boot:globalThis.documentProbeBoot});
    reportProbe({cycle:cycle()});
    const moduleKey = './lazy.js';
    const modules = {'./lazy.js': () => import('./lazy.js')};
    modules[moduleKey]().then(value => reportProbe({keyRetained:value.marker}));
    WebAssembly.instantiateStreaming(fetch('/empty.wasm')).then(() => reportProbe({wasm:true}));
    const frame = document.createElement('iframe');
    frame.sandbox = 'allow-scripts';
    frame.srcdoc = '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; script-src ' + location.origin + '/frame.js"><script src="/frame.js"></script>';
    addEventListener('message', event => {
      if (event.source === frame.contentWindow && event.data?.fixture === 'cached-frame-loaded') reportProbe({frame:true});
    });
    document.body.append(frame);
    const audio = new AudioContext();
    audio.audioWorklet.addModule('/worklet.js').then(() => {reportProbe({worklet:true});return audio.close();})
      .catch(error => reportProbe({workletError:String(error)}));
    const lazyPath = './lazy.js';
    import(lazyPath).then(value => reportProbe({lazyModule:value.marker}));
    fetch('/data.json').then(response => response.json()).then(value => reportProbe({jsonFetch:value.marker}));
    const workerURL = new URL('/assets/worker.js', location.href);
    workerURL.searchParams.set('retry', '1');
    const worker = new Worker(workerURL.href, {type:'module'});
    worker.onmessage = event => {reportProbe({worker:event.data});worker.terminate();};
    worker.onerror = event => reportProbe({workerError:event.message || 'worker-error'});
    export function fromMain() { return 'cycle-retained'; }
  `),
  source('/assets/dependency.js', `
    import { fromMain } from './main.js';
    export const marker = 'cached-module-loaded';
    export const cycle = () => fromMain();
  `),
  source('/assets/lazy.js', `export const marker = 'cached-lazy-loaded';`),
  source('/assets/worker.js', `import { marker } from './worker-dependency.js'; postMessage(marker);`),
  source('/assets/worker-dependency.js', `export const marker = 'cached-worker-loaded';`),
  source('/data.json', '{"marker":"cached-json-loaded"}', 'application/json'),
  source('/assets/image.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><path fill="green" d="M0 0h8v8H0z"/></svg>', 'image/svg+xml'),
  source('/assets/main.css', '#cached-style {color:rgb(12, 34, 56); background-image:url(/assets/image.svg)}', 'text/css'),
]

export const runDocumentProbe = async () => {
  const cache = await caches.open('nessie-native-probe-only')
  const response = await cache.match('/probe-object')
  const cookie = document.cookie.includes('nessieProbeReadable=present')
  const local = localStorage.getItem('nessie-probe-origin') === 'persistent-origin'
  const stored = response && (await response.text()) === 'cache-storage-loaded'
  const release = createReleaseResources(files)
  installReleaseResources(release)
  const rejectedPolicies = [
    '<meta http-equiv="Content-Security-Policy" content="script-src /frame.js"><script src="/frame.js"></script>',
    '<meta http-equiv="Content-Security-Policy" content="script-src &apos;nonce-bad!&apos;"><script nonce="bad!" src="/frame.js"></script>',
  ]
  const policyPreserved = rejectedPolicies.every(html => {
    const parsed = new DOMParser().parseFromString(release.html(html, false), 'text/html')
    const script = parsed.querySelector('script')
    return script.hasAttribute('src') && script.textContent === ''
  })
  globalThis.documentProbeState = {mode:'linked-https', origin:location.origin, href:location.href,
    secureContext:isSecureContext, policyPreserved, cookiePreserved:cookie, localStoragePreserved:local, cachePreserved:Boolean(stored)}
  globalThis.reportProbe = value => {
    Object.assign(globalThis.documentProbeState, value)
    const output = document.querySelector('#result')
    if (output) output.textContent = JSON.stringify(globalThis.documentProbeState, null, 2)
    globalThis.webkit?.messageHandlers?.cacheProbe?.postMessage(globalThis.documentProbeState)
  }
  addEventListener('error', event => reportProbe({error:event.message || 'resource-error'}))
  addEventListener('unhandledrejection', event => reportProbe({rejection:String(event.reason)}))
  const html = release.html(`<!doctype html><html><head><meta name="viewport" content="width=device-width">
    <script src="/boot-theme.js"></script><link rel="stylesheet" href="/assets/main.css"><script type="module" src="/assets/main.js"></script></head>
    <body><h1 id="cached-style">Nessie document transport probe</h1><pre id="result">Checking…</pre>
    <img id="cached-image" src="/assets/image.svg"></body></html>`)
  document.open(); document.write(html); document.close()
  reportProbe({documentReplaced:true})
  setTimeout(() => reportProbe({css:getComputedStyle(document.querySelector('#cached-style')).color,
    image:document.querySelector('#cached-image').naturalWidth}), 1000)
}

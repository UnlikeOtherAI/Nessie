// Actual SPA over deterministic HTTP/WebSocket fixtures for the native WebView.
import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { resolve } from 'node:path'
import { createServer as createViteServer } from 'vite'
import WebSocket from 'ws'
import { createHeaderFixture } from './fixture-registry.mjs'
import { fixtureHttpHandler, attachFixtureSocket, seedFixtureHtml } from '../support/fixture-http-adapter.mjs'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'

const root = resolve(process.env.NESSIE_HEADER_SOURCE_ROOT ?? resolve(import.meta.dirname, '../../..'))
const ports = resolveDevPorts(process.env)
assert.ok(process.env.NESSIE_API_PORT && process.env.NESSIE_ADMIN_PORT,
  'Native fixture requires an explicitly reserved API/admin pair')
let selection = { family: 'dashboard' }
let fixture = await createHeaderFixture(selection)
let generation = Date.now()
let descriptor = null
const control = () => ({ selection, path: fixture.path, setup: fixture.setup ?? null, generation, descriptor })
const api = createHttpServer((request, response) => {
  if (request.url === '/health') { response.end('native-header-fixture'); return }
  if (request.url === '/api/__header-fixture/control') {
    if (request.method === 'GET') { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(control())); return }
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', async () => {
      try {
        const next = JSON.parse(body)
        const nextFixture = await createHeaderFixture(next)
        selection = next; fixture = nextFixture; generation += 1; descriptor = null
        response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(control()))
      } catch (error) { response.writeHead(400); response.end(String(error)) }
    })
    return
  }
  if (request.url === '/api/__header-fixture/descriptor') {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => { descriptor = JSON.parse(body); response.end('ok') })
    return
  }
  if (request.url === '/api/__header-fixture/diagnostics') {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => { console.log('Native page diagnostic:', body.slice(0, 4000)); response.end('ok') })
    return
  }
  void fixtureHttpHandler(fixture)(request, response)
})
const sockets = new WebSocket.Server({ server: api })
sockets.on('connection', socket => { if (fixture.connect) attachFixtureSocket(fixture, socket) })
await new Promise((done, reject) => {
  api.once('error', reject)
  api.listen(ports.api, '0.0.0.0', done)
})
const vite = await createViteServer({
  root: resolve(root, 'admin'), configFile: resolve(root, 'admin/vite.config.ts'),
  optimizeDeps: { entries: [resolve(root, 'admin/index.html')] },
  plugins: [{ name: 'native-header-fixture-session', transformIndexHtml(html) {
      return seedFixtureHtml(html).replace('<head>', `<head><script>
// Keep the local fixture's recent-menu data independent of earlier capture cases.
for(const key of Object.keys(localStorage)){
if(key.startsWith('nessie.recentChannels'))localStorage.removeItem(key);
}
window.addEventListener('error',e=>fetch('/api/__header-fixture/diagnostics',{
method:'POST',body:JSON.stringify({kind:'error',message:e.message,file:e.filename,line:e.lineno})}));
window.addEventListener('unhandledrejection',e=>fetch('/api/__header-fixture/diagnostics',{
method:'POST',body:JSON.stringify({kind:'rejection',message:String(e.reason)})}));
setInterval(async()=>{
const state=await fetch('/api/__header-fixture/control').then(r=>r.json());
const seen=sessionStorage.getItem('native-header-generation');
if(seen!==String(state.generation)){
sessionStorage.setItem('native-header-generation',String(state.generation));
if(seen!==null){ location.assign(state.path); return }
}
const bars=await import('/src/navigation/screen-bar.ts');
const layer=bars.currentScreenLayerKey(); const published=bars.screenBarFor(layer);
const shell=bars.screenBarFor('shell');
const grid=[...document.querySelectorAll('.react-grid-item')].map(item=>({
className:item.className,style:item.getAttribute('style'),
handles:[...item.querySelectorAll('.react-resizable-handle')].map(handle=>({
className:handle.className,display:getComputedStyle(handle).display,
visibility:getComputedStyle(handle).visibility,opacity:getComputedStyle(handle).opacity,
after:getComputedStyle(handle,'::after').borderRightWidth,
})),
}));
const geometry={width:innerWidth,height:innerHeight,pointerFine:matchMedia('(pointer:fine)').matches,grid};
if(published||shell)fetch('/api/__header-fixture/descriptor',{
method:'POST',body:JSON.stringify({layer,bar:published?.bar??null,shell:shell?.bar??null,path:location.pathname,geometry})});
},1000);
</script>`)
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (new URL(request.url, 'http://fixture').pathname !== '/') { next(); return }
        response.writeHead(302, { location: fixture.path })
        response.end()
      })
    },
  }],
})
await vite.listen()
assert.equal(await fetch(`http://127.0.0.1:${ports.api}/health`).then(response => response.text()),
  'native-header-fixture')
const html = await fetch(`http://127.0.0.1:${ports.admin}`).then(response => response.text())
assert.ok(html.includes('@vite/client') && html.includes('dashboard-eval'))
console.log(JSON.stringify({ ready: true, apiPort: ports.api, adminPort: ports.admin, path: fixture.path }))
const stop = async () => {
  sockets.close()
  api.close()
  await vite.close()
  process.exit(0)
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)

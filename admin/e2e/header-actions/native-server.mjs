// Actual SPA over deterministic HTTP/WebSocket fixtures for the native WebView.
import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { resolve } from 'node:path'
import { createServer as createViteServer } from 'vite'
import WebSocket from 'ws'
import { createDashboardFixture, dashboardPath } from '../dashboard-designer/fixtures.mjs'
import { fixtureHttpHandler, attachFixtureSocket, seedFixtureHtml } from '../support/fixture-http-adapter.mjs'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'

const root = resolve(import.meta.dirname, '../../..')
const ports = resolveDevPorts(process.env)
assert.ok(process.env.NESSIE_API_PORT && process.env.NESSIE_ADMIN_PORT,
  'Native fixture requires an explicitly reserved API/admin pair')
const fixture = createDashboardFixture()
const respond = fixtureHttpHandler(fixture)
const api = createHttpServer((request, response) => {
  if (request.url === '/health') { response.end('native-header-fixture'); return }
  if (request.url === '/api/__header-fixture/diagnostics') {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => { console.log('Native page diagnostic:', body.slice(0, 4000)); response.end('ok') })
    return
  }
  void respond(request, response)
})
const sockets = new WebSocket.Server({ server: api })
sockets.on('connection', socket => attachFixtureSocket(fixture, socket))
await new Promise((done, reject) => {
  api.once('error', reject)
  api.listen(ports.api, '0.0.0.0', done)
})
const vite = await createViteServer({
  root: resolve(root, 'admin'), configFile: resolve(root, 'admin/vite.config.ts'),
  plugins: [{ name: 'native-header-fixture-session', transformIndexHtml(html) {
      return seedFixtureHtml(html).replace('<head>', `<head><script>
window.addEventListener('error',e=>fetch('/api/__header-fixture/diagnostics',{
method:'POST',body:JSON.stringify({kind:'error',message:e.message,file:e.filename,line:e.lineno})}));
window.addEventListener('unhandledrejection',e=>fetch('/api/__header-fixture/diagnostics',{
method:'POST',body:JSON.stringify({kind:'rejection',message:String(e.reason)})}));
</script>`)
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url !== '/') { next(); return }
        response.writeHead(302, { location: dashboardPath })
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
console.log(JSON.stringify({ ready: true, apiPort: ports.api, adminPort: ports.admin, dashboardPath }))
const stop = async () => {
  sockets.close()
  api.close()
  await vite.close()
  process.exit(0)
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)

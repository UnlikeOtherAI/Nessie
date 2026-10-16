// A temporary loopback review URL for the same production routes and controlled
// HTTP fixture used by the browser eval. Never connect this to a real API.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { ADMIN_URL, API_PORT, API_URL, adminMode } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installBaselineFixture } from './scenarios/perf-00/baseline-fixture.mjs'

let respond
await installBaselineFixture({ addInitScript: async () => {}, routeWebSocket: async () => {},
  route: async (_pattern, handler) => { respond = handler } }, { threadRows: 25, cards: 50, pages: 100 })
const admin = await startAdmin({ reuseExisting: process.argv.includes('--reuse') })
const html = await fetch(ADMIN_URL).then((response) => response.text())
assert.equal(html.includes('@vite/client'), adminMode() === 'dev', 'Review server build mode must match')
const server = createServer(async (request, response) => {
  const url = new URL(request.url, API_URL)
  try {
    if (url.pathname === '/health' || url.pathname === '/api/health') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ status: 'ok', fixtureMode: 'mock-http', purpose: 'interface-performance-review' }))
      return
    }
    if (url.pathname.startsWith('/api/')) {
      let body = ''
      for await (const chunk of request) body += chunk
      const fixtureRequest = { url: () => url.href, method: () => request.method,
        postDataJSON: () => body ? JSON.parse(body) : null }
      await respond({ request: () => fixtureRequest, fulfill: async (result) => {
        response.writeHead(result.status ?? 200, { 'content-type': result.contentType ?? 'application/json',
          'cache-control': 'no-store' })
        response.end(result.json === undefined ? result.body ?? '' : JSON.stringify(result.json))
      } }, fixtureRequest)
      return
    }
    const upstream = await fetch(`${ADMIN_URL}${request.url}`, { headers: { 'accept-encoding': 'identity' } })
    const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream'
    response.writeHead(upstream.status, { 'content-type': contentType, 'cache-control': 'no-store' })
    if (contentType.includes('text/html')) {
      const source = await upstream.text()
      response.end(source.replace('<head>', `<head><script>
        localStorage.setItem('nessie.admin.token', 'interface-performance-synthetic');
      </script>`))
    } else response.end(Buffer.from(await upstream.arrayBuffer()))
  } catch {
    if (!response.headersSent) response.writeHead(500)
    response.end('Synthetic review fixture failed')
  }
})
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(API_PORT, '127.0.0.1', resolve)
  })
  const health = await fetch(`${API_URL}/health`).then((response) => response.json())
  assert.equal(health.fixtureMode, 'mock-http')
  console.log(`interface-performance: synthetic ${adminMode()} review at ${API_URL}/channels`)
  await new Promise((resolve) => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve) })
} finally {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await stopProcess(admin)
}

// Local synthetic API for independent rendered inspection; no real identity or database.
import { createServer } from 'node:http'
import { resolveAdminPort, resolveApiPort } from '../../../../../scripts/dev-ports.mjs'
import { prepareTicketFixture } from './tickets.mjs'

const handlers = []
const context = { addInitScript: async () => undefined, routeWebSocket: async () => undefined,
  route: async (_pattern, handler) => { handlers.unshift(handler) } }
const fixture = await prepareTicketFixture({ context, page: { on: () => undefined } })
const apiPort = resolveApiPort()
const server = createServer(async (incoming, response) => {
  if (incoming.url === '/health') { response.end('Synthetic PERF-01 fixture'); return }
  const chunks = []
  for await (const chunk of incoming) chunks.push(chunk)
  const body = Buffer.concat(chunks).toString('utf8')
  const request = { url: () => `http://127.0.0.1:${apiPort}${incoming.url}`, method: () => incoming.method,
    postDataJSON: () => body ? JSON.parse(body) : null }
  const dispatch = async (index) => {
    const route = { request: () => request, fallback: () => dispatch(index + 1),
      fulfill: async ({ json, status = 200, body: content = '', contentType, headers = {} }) => {
        response.writeHead(status, { 'content-type': json ? 'application/json' : contentType ?? 'text/plain', ...headers })
        response.end(json ? JSON.stringify(json) : content)
      } }
    if (!handlers[index]) { response.writeHead(404); response.end(); return }
    await handlers[index](route, request)
  }
  try { await dispatch(0) } catch {
    if (!response.headersSent) response.writeHead(500)
    response.end('Synthetic fixture error')
  }
})
server.listen(apiPort, '127.0.0.1', () => {
  console.log(`PERF-01 synthetic API healthy on http://127.0.0.1:${apiPort}/health`)
  console.log(`Preview http://127.0.0.1:${resolveAdminPort()}/e2e/interface-performance/scenarios/perf-01/preview.html`)
  console.log(`Ticket fixture ${fixture.task.id}; stop with Ctrl+C.`)
})

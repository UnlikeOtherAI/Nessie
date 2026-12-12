import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { menuSavedReadFixture } from '../read-cache/menu-fixture.mjs'
import { agents, conversation } from '../channel-menu-loading/fixtures.mjs'
import { AgentAvailabilityProjectionSchema, MeResponseSchema, NEWSLETTER_SIGNUP_PUBLIC_PATHS } from '@nessie/schemas'

export const nativeCachePublicFormId = '11111111-1111-4111-8111-000000000901'

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' }

export const fixtureToken = () => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  exp: Math.floor(Date.now() / 1000) + 86400,
})).toString('base64url')}.fixture-only-signature`

/** Real HTTP fixtures preserve the engine cache; Playwright routing disables it. */
export const serveAdminCache = async ({ directory, port = 0, latencyMs = 150, bytesPerSecond = 1_250_000,
  requireSignIn = false, gzipArchive = false, evidence }) => {
  let root = resolve(directory)
  let offline = false
  let corrupt = null
  let fixture = menuSavedReadFixture()
  let heldSession = null
  let releaseSession
  let refusedSession = false
  const barriers = new Map()
  const apiFailures = new Map()
  const nginx = await readFile(new URL('../../../infrastructure/docker/admin-nginx.conf', import.meta.url), 'utf8')
  const csp = `${/set \$csp_base "([^"]+)";/.exec(nginx)[1]}; frame-ancestors 'none'`
  const requests = []
  const validMe = (me) => MeResponseSchema.parse({ ...me,
    auth: { ...me.auth, providerType: 'local-bootstrap' } })
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host}`)
      const path = url.pathname
      const record = { path, at: Date.now(), status: 200, bytes: 0, api: path.startsWith('/api/') }
      if (path === '/api/v1/agents') record.scope = url.searchParams.get('scope') ?? 'visible'
      requests.push(record)
      response.once('finish', () => { record.finishedAt = Date.now() })
      response.once('close', () => {
        if (!response.writableFinished) { record.abortedAt = Date.now(); record.finishedAt = record.abortedAt }
      })
      if (barriers.has(path)) await barriers.get(path).promise
      if (offline && !record.api) {
        record.status = 503; response.writeHead(503).end(); return
      }
      await delay(latencyMs)
      if (response.destroyed) return
      if (record.api) {
        if (apiFailures.has(path)) {
          const status = apiFailures.get(path)
          record.status = status
          response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ error: { code: 'TEST_LOAD_FAILURE', message: 'Content could not load' } }))
          return
        }
        const active = conversation(agents[0], 0)
        const readbacks = {
          [`/api/v1/messaging/threads/${active.id}/reminders`]: { reminders: [], nextCursor: null },
          [`/api/v1/messaging/threads/${active.id}/document-streams`]: { sessions: [] },
          [`/api/v1/messaging/threads/${active.id}/thinking`]: { runs: [] },
          [`/api/v1/agents/${agents[0].id}/conversations`]: [active],
          '/api/v1/executors/executor-leases': [],
          '/api/v1/agents/retired-identities': [],
        }
        if (Object.hasOwn(readbacks, path)) {
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ data: readbacks[path], meta: { hasMore: false, nextCursor: null } }))
          return
        }
        if (path === NEWSLETTER_SIGNUP_PUBLIC_PATHS.form(nativeCachePublicFormId)) {
          record.status = 404
          response.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Form not found' } }))
          return
        }
        if (/^\/api\/v1\/agents\/[^/]+\/availability$/.test(path)) {
          const data = AgentAvailabilityProjectionSchema.parse({ availability: 'unknown', reason: 'unconfigured',
            revision: 0, serverTime: new Date().toISOString(),
            validUntil: new Date(Date.now() + 86_400_000).toISOString() })
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ data }))
          return
        }
        if (path === '/api/v1/identity/brand/logo') { record.status = 204; response.writeHead(204).end(); return }
        if (path === '/api/auth/session' && request.method === 'DELETE') {
          record.status = 204; response.writeHead(204).end(); return
        }
        if (path === '/api/v1/identity/statuses') {
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ data: [] }))
          return
        }
        if (path === '/api/__native-cache-evidence' && evidence) {
          const parts = []
          for await (const part of request) parts.push(part)
          await evidence(JSON.parse(Buffer.concat(parts).toString('utf8')))
          response.writeHead(204).end(); return
        }
        if (path === '/api/auth/refresh' || requireSignIn && path === '/api/auth/me'
          && !request.headers.authorization) {
          record.status = 401
          response.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Sign in' } }))
          return
        }
        if (path === '/api/auth/debug-login/redeem') {
          let me
          await fixture.respond({ request: () => ({ url: () => new URL('/api/auth/me', url).href,
            method: () => 'GET' }), fulfill: async ({ json, body }) => {
            me = validMe((json ?? JSON.parse(body)).data)
          } })
          const payload = JSON.stringify({ data: { token: fixtureToken(), me,
            accountSlot: request.headers['x-nessie-account-slot'] ?? null } })
          record.bytes = Buffer.byteLength(payload)
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(payload)
          return
        }
        if (path === '/api/site-agent/pilot') {
          const payload = JSON.stringify({ data: { enabled: false, canTeach: false } })
          record.bytes = Buffer.byteLength(payload)
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(payload)
          return
        }
        if (path === '/api/hosts/resolve') {
          const payload = JSON.stringify({ data: { kind: null } })
          record.bytes = Buffer.byteLength(payload)
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(payload)
          return
        }
        if (path === '/api/auth/me') {
          if (heldSession) await heldSession
          if (refusedSession) {
            record.status = 403
            response.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
              .end(JSON.stringify({ error: { code: 'UOA_ACCESS_REVOKED', message: 'Access revoked' } }))
            return
          }
        }
        const parts = []
        for await (const part of request) parts.push(part)
        const body = Buffer.concat(parts).toString('utf8')
        await fixture.respond({
          request: () => ({ url: () => url.href, method: () => request.method,
            postDataJSON: () => JSON.parse(body) }),
          fulfill: async ({ json, body, status = 200, contentType, headers = {} }) => {
            const sessionResponse = path === '/api/auth/me' || path === '/api/auth/me/preferences'
            const envelope = sessionResponse && status === 200 ? json ?? JSON.parse(body) : null
            if (envelope?.data?.user) {
              // Older menu fixtures predate the current provider enum. A
              // startup snapshot must pass the same schema as a real /me.
              json = { ...envelope, data: validMe(envelope.data) }
            }
            const payload = Buffer.from(json !== undefined ? JSON.stringify(json) : body ?? '')
            record.bytes = payload.length; record.status = status
            response.writeHead(status, { 'Content-Type': contentType ?? 'application/json',
              'Cache-Control': 'no-store', ...headers }).end(payload)
          },
        })
        return
      }
      let file = resolve(root, `.${path}`)
      if (file !== root && !file.startsWith(`${root}${sep}`)) { response.writeHead(404).end(); return }
      let exists = await stat(file).catch(() => null)
      if (!exists?.isFile()) {
        if (path.startsWith('/admin-assets/') || path.startsWith('/.nessie-native-admin/') || extname(path)) {
          record.status = 404; response.writeHead(404).end(); return
        }
        file = resolve(root, 'index.html')
        exists = await stat(file)
      }
      let bytes = await readFile(file)
      if (path === corrupt) bytes = Buffer.concat([bytes, Buffer.from('corrupt')])
      const extension = extname(file)
      let encoding
      if (path.startsWith('/admin-assets/') && /\.(?:m?js|css|svg|json|wasm)$/.test(file)) {
        const accepted = request.headers['accept-encoding'] ?? ''
        const suffix = /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gz' : null
        if (suffix) {
          const compressed = await readFile(`${file.slice(0, -extension.length)}.${suffix}${extension}`).catch(() => null)
          if (compressed) { bytes = compressed; encoding = suffix === 'br' ? 'br' : 'gzip' }
        }
      }
      if (gzipArchive && path.startsWith('/.nessie-native-admin/objects/')
        && /\bgzip\b/.test(request.headers['accept-encoding'] ?? '')) {
        bytes = gzipSync(bytes)
        encoding = 'gzip'
      }
      const immutable = path.startsWith('/admin-assets/') || path.startsWith('/.nessie-native-admin/')
      const nativeControl = path === '/sw.js' && url.searchParams.get('nativeCache') === '1'
        || /^\/native-admin-cache-(store|controller|worker|copy)\.js$/.test(path)
      const modified = exists.mtime.toUTCString()
      const etag = `"${createHash('sha256').update(bytes).digest('hex')}"`
      const unchanged = request.headers['if-none-match']
        ? request.headers['if-none-match'] === etag : request.headers['if-modified-since'] === modified
      if (unchanged && !immutable) {
        record.status = 304; response.writeHead(304, { 'Last-Modified': modified, ETag: etag }).end(); return
      }
      response.writeHead(200, {
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        'Content-Length': bytes.length, 'Last-Modified': modified, ETag: etag,
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable'
          : nativeControl ? 'public, max-age=86400' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        ...(extension === '.html' ? { 'Content-Security-Policy': csp, 'X-Frame-Options': 'DENY' } : {}),
        ...(encoding ? { 'Content-Encoding': encoding, Vary: 'Accept-Encoding' } : {}),
      })
      const size = 64 * 1024
      for (let offset = 0; offset < bytes.length && !response.destroyed; offset += size) {
        response.write(bytes.subarray(offset, offset + size))
        record.bytes += Math.min(size, bytes.length - offset)
        if (offset + size < bytes.length) await delay(size / bytesPerSecond * 1000)
      }
      response.end()
    } catch (error) {
      if (!response.destroyed && !response.headersSent) response.writeHead(500).end(String(error))
      else response.destroy(error)
    }
  })
  // The real sidebar opens its activity socket. Keep a quiet, valid connection
  // instead of turning the upgrade into an unhandled HTTP fixture request.
  const sockets = new Set()
  server.on('upgrade', (request, socket) => {
    if (new URL(request.url, 'http://localhost').pathname !== '/api/v1/messaging/activity') { socket.destroy(); return }
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    sockets.add(socket)
    socket.on('data', () => undefined)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
  })
  await new Promise((done, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', done) })
  const origin = `http://app.localhost:${server.address().port}`
  return {
    origin, requests,
    failApi: (path, status) => { if (status) apiFailures.set(path, status); else apiFailures.delete(path) },
    useDirectory: (directory) => { root = resolve(directory) },
    setOffline: (value) => { offline = value },
    corrupt: (path) => { corrupt = path },
    resetFixture: () => { fixture = menuSavedReadFixture() },
    fixture: () => fixture,
    holdSession: () => { heldSession = new Promise((done) => { releaseSession = done }) },
    releaseSession: () => { heldSession = null; releaseSession?.() },
    refuseSession: (refused) => { refusedSession = refused },
    resetRequests: () => { requests.length = 0 },
    holdPath: (path) => {
      let release
      const promise = new Promise((done) => { release = done })
      barriers.set(path, { promise, release })
    },
    releasePath: (path) => { barriers.get(path)?.release(); barriers.delete(path) },
    close: () => new Promise((done) => {
      for (const socket of sockets) socket.destroy()
      server.closeAllConnections(); server.close(done)
    }),
  }
}

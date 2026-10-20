import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const MAX_BYTES = 8_192
const SHUTDOWN_GRACE_MS = 1_000
const codePattern = /^[A-Za-z0-9_-]{43}$/

/** Structural validation only; the real LoginPage and UOA own redemption. */
export const validatedGrant = (raw, expectedOrigin) => {
  if (typeof raw !== 'string' || raw.length > 2_048) throw new Error('GRANT_INVALID')
  const trimmed = raw.trim()
  if (codePattern.test(trimmed)) return trimmed
  let value
  try { value = JSON.parse(trimmed) } catch { throw new Error('GRANT_INVALID') }
  if (!value || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'token,url'
    || typeof value.token !== 'string' || !codePattern.test(value.token)
    || typeof value.url !== 'string') throw new Error('GRANT_INVALID')
  let url
  try { url = new URL(value.url) } catch { throw new Error('GRANT_INVALID') }
  if (url.origin !== expectedOrigin || url.pathname !== '/' || url.search || url.hash
    || url.username || url.password) throw new Error('GRANT_WRONG_APP')
  return value.token
}

const intakeHtml = (nonce) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="referrer" content="no-referrer"><title>Nessie live verification</title>
<h1>Nessie live verification</h1><p>Paste one normal Session debug code or its JSON.
The local driver keeps it in memory and uses Nessie's sign-in screen.</p>
<form><label for="grant">One-off login code</label><br>
<textarea id="grant" name="grant" autocomplete="off" spellcheck="false" rows="6" cols="64" required></textarea>
<br><button type="submit">Transfer once</button></form><p role="status"></p>
<script nonce="${nonce}">
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault(); const field = document.querySelector('textarea');
  const body = new URLSearchParams({grant:field.value}); field.value = '';
  document.querySelector('button').disabled = true;
  try {
    const response = await fetch(location.pathname, {method:'POST', credentials:'omit', cache:'no-store',
      headers:{'Content-Type':'application/x-www-form-urlencoded'}, body});
    body.set('grant','');
    document.querySelector('[role=status]').textContent = response.ok ? 'Transferred. Close this tab.' : 'Transfer refused.';
  } catch { body.set('grant',''); document.querySelector('[role=status]').textContent = 'Transfer unavailable.'; }
});</script></html>`

/** One valid intake, loopback only, exact Origin/Host, no body or exception logging. */
export const startGrantIntake = async ({ origin, timeoutMs = 15 * 60_000, port = 0 }) => {
  const path = `/${randomBytes(24).toString('hex')}`
  const nonce = randomBytes(24).toString('base64')
  let resolveGrant, rejectGrant, accepted = false, expectedHost, closePromise
  const sockets = new Set()
  const grant = new Promise((resolve, reject) => { resolveGrant = resolve; rejectGrant = reject })
  const server = createServer(async (request, response) => {
    const reply = (status, text) => { response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(text) }
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'`)
    if (request.headers.host !== expectedHost || request.url !== path) return reply(404, 'Unavailable')
    if (request.method === 'GET') return reply(accepted ? 410 : 200, accepted ? 'Already transferred.' : intakeHtml(nonce))
    if (request.method !== 'POST') return reply(405, 'Unavailable')
    if (accepted) return reply(410, 'Already transferred.')
    if (request.headers.origin !== `http://${expectedHost}`
      || request.headers['content-type'] !== 'application/x-www-form-urlencoded') return reply(403, 'Refused')
    const chunks = []
    let size = 0, token
    try {
      for await (const chunk of request) {
        size += chunk.length
        if (size > MAX_BYTES) { reply(413, 'Refused'); request.resume(); return }
        chunks.push(chunk)
      }
      const values = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
      if ([...values.keys()].join(',') !== 'grant') return reply(400, 'Refused')
      token = validatedGrant(values.get('grant'), origin)
      values.set('grant', '')
      if (accepted) return reply(410, 'Already transferred.')
      accepted = true
      clearTimeout(timer)
      const acceptedToken = token
      response.once('finish', () => resolveGrant(acceptedToken))
      response.once('close', () => {
        if (!response.writableFinished) rejectGrant(new Error('INTAKE_TRANSFER_FAILED'))
      })
      reply(200, 'Transferred. Close this tab.')
    } catch { reply(400, 'Refused') }
    finally { chunks.forEach((chunk) => chunk.fill(0)); token = undefined }
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.requestTimeout = 10_000
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  expectedHost = `127.0.0.1:${server.address().port}`
  const close = () => {
    if (closePromise) return closePromise
    clearTimeout(timer)
    closePromise = new Promise((resolve) => {
      let deadline
      server.close(() => { clearTimeout(deadline); resolve() })
      server.closeIdleConnections()
      // Chrome may preconnect without ever sending an HTTP request. Node's
      // idle-HTTP closer does not retire those sockets; all are owned here.
      deadline = setTimeout(() => { for (const socket of sockets) socket.destroy() }, SHUTDOWN_GRACE_MS)
      deadline.unref()
    })
    return closePromise
  }
  const timer = setTimeout(() => { rejectGrant(new Error('INTAKE_EXPIRED')); void close() }, timeoutMs)
  return { url: `http://${expectedHost}${path}`, grant, close }
}

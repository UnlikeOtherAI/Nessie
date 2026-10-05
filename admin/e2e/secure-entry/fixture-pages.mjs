// The four canary pages of the secure-entry proof
// (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md → "Proof"),
// served over https on loopback with a throwaway self-signed certificate: a
// cloud browser takes a secure entry only on an https page, and the page has
// to be one the test owns. Every page labels its password field "Password" and
// its username field "Username", so a scripted model finds them by name.
//
// - plain: a sign-in form;
// - show: a "Show password" button that turns the field into text;
// - mirror: what is typed, copied into visible text and into the title;
// - get: a form sent by GET, which carries the password into the address. Its
//   field is named `pw`: the structural secret scanner masks a `password=`
//   value on its own, and the proof measures the scrub, not the scanner.
//
// The server records every request path so a test can see what reached it.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const page = (title, body, script = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
<body><main>${body}</main>${script ? `<script>${script}</script>` : ''}</body></html>`

const signInForm = (attributes, extra = '', passwordName = 'password') => `<h1>Sign in</h1>
<form ${attributes}>
  <label>Username <input id="username" name="username" type="text" autocomplete="off"></label>
  <label>Password <input id="password" name="${passwordName}" type="password" autocomplete="off"></label>
  ${extra}
  <button id="submit" type="submit">Sign in</button>
</form>`

export const FIXTURE_PAGES = {
  plain: page('Plain sign-in', signInForm('method="post" action="/signed-in"')),
  show: page(
    'Show password sign-in',
    signInForm('method="post" action="/signed-in"', '<button id="toggle" type="button">Show password</button>'),
    `document.getElementById('toggle').addEventListener('click', () => {
      const field = document.getElementById('password')
      field.type = field.type === 'password' ? 'text' : 'password'
    })`,
  ),
  mirror: page(
    'Mirror sign-in',
    `${signInForm('method="post" action="/signed-in"')}<p id="mirror">You typed: nothing yet</p>`,
    `document.getElementById('password').addEventListener('input', (event) => {
      document.getElementById('mirror').textContent = 'You typed: ' + event.target.value
      document.title = 'Mirror ' + event.target.value
    })`,
  ),
  get: page('GET sign-in', signInForm('method="get" action="/landing"', '', 'pw')),
  landing: page('Signed in', '<h1>Signed in</h1><p>Welcome back.</p>'),
  'signed-in': page('Signed in', '<h1>Signed in</h1><p>Welcome back.</p>'),
}

/** A throwaway certificate for localhost and 127.0.0.1; OpenSSL is on PATH, or in Git for Windows' usr/bin. */
const selfSignedCertificate = () => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-secure-entry-tls-'))
  const key = join(directory, 'key.pem')
  const cert = join(directory, 'cert.pem')
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore', windowsHide: true })
    return { cert: readFileSync(cert), key: readFileSync(key) }
  } finally {
    rmSync(directory, { force: true, recursive: true })
  }
}

/**
 * Serve the pages on one port. `origins.localhost` and `origins.loopback` are
 * two origins on that one server — the second is "another site" to the first.
 */
export const startFixturePages = async () => {
  const requests = []
  const server = createServer(selfSignedCertificate(), (request, response) => {
    const url = new URL(request.url ?? '/', 'https://localhost')
    requests.push(`${request.method} ${url.pathname}${url.search}`)
    const name = url.pathname.replace(/^\/+/u, '') || 'plain'
    const body = FIXTURE_PAGES[name]
    if (!body) {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('not found')
      return
    }
    response.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' })
    response.end(body)
  })
  await new Promise((ready, failed) => {
    server.once('error', failed)
    server.listen(0, '127.0.0.1', ready)
  })
  const { port } = server.address()
  return {
    close: () => new Promise((done) => { server.close(() => done()) }),
    origins: { localhost: `https://localhost:${port}`, loopback: `https://127.0.0.1:${port}` },
    requests: () => [...requests],
  }
}

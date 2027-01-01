import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { callback, SandboxError } from '../../src/services/finance-hmrc-vat/sandbox.js'

/** The human signs in directly at HMRC. Only the short-lived redirect lands here. */
export function authorise(login: URL, show: (link: string) => void, port = Number(new URL(callback).port)): Promise<URL> {
  const target = new URL(callback)
  const start = '/start/' + randomUUID()
  return new Promise((resolve, reject) => {
    let started = false
    const server = createServer((request, response) => {
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('Content-Type', 'text/plain; charset=utf-8')
      response.setHeader('Referrer-Policy', 'no-referrer')
      response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
      if (request.method !== 'GET' || request.headers.host !== target.host || !request.url?.startsWith('/')) {
        response.writeHead(400).end()
        return
      }
      if (!started && request.url === start) {
        started = true
        response.writeHead(302, { Location: login.href }).end()
        return
      }
      if (!started || !request.url.startsWith(target.pathname + '?')) {
        response.writeHead(404).end()
        return
      }
      const result = new URL(target.origin + request.url)
      if (result.searchParams.get('state') !== login.searchParams.get('state')) {
        response.writeHead(400).end()
        return
      }
      response.end('Return to the Nessie sandbox terminal. You can close this tab.')
      clearTimeout(deadline)
      server.close()
      resolve(result)
    })
    const deadline = setTimeout(() => {
      server.close()
      server.closeAllConnections()
      reject(new SandboxError('HMRC sandbox sign-in timed out.'))
    }, 300_000)
    server.once('error', () => {
      clearTimeout(deadline)
      reject(new SandboxError('Cannot start the local HMRC callback. Check port ' + target.port + '.'))
    })
    server.listen(port, '127.0.0.1', () => {
      const address = server.address()
      if (address && typeof address !== 'string') target.port = String(address.port)
      show(target.origin + start)
    })
  })
}

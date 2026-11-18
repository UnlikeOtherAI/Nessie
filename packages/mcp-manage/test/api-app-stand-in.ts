import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { after, before } from 'node:test'

import type { PinnedFetch } from '@nessie/runtime'

/**
 * A local stand-in for a vendor's API. The address the executor builds still
 * passes the real pinned-egress validation (a public address is resolved for
 * it); only the final socket is the stand-in's, which records the request as
 * the vendor would have received it.
 */

export type Seen = { method: string; path: string; host: string; headers: IncomingMessage['headers']; body: string }

export const createStandIn = () => {
  const seen: Seen[] = []
  let reply: (res: ServerResponse) => void = (res) => { res.writeHead(200).end('{}') }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      seen.push({ method: req.method ?? '', path: req.url ?? '', host: String(req.headers['x-pinned-host'] ?? ''),
        headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      reply(res)
    })
  })
  before(async () => { await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)) })
  after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())) })

  /** Send the pinned request's method, path, headers and body to the stand-in, and hand back its raw answer. */
  const fetchImpl: PinnedFetch = (url, init) => new Promise((resolve, reject) => {
    const headers = Object.fromEntries(init.headers as [string, string][])
    const out = httpRequest({
      host: '127.0.0.1', port: (server.address() as AddressInfo).port, method: init.method ?? 'GET',
      path: `${url.pathname}${url.search}`, headers: { ...headers, 'x-pinned-host': url.host },
    }, (res) => {
      const status = res.statusCode ?? 500
      const body = status === 204 || status === 304 ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>
      resolve(new Response(body, { status, headers: res.headers as Record<string, string> }))
    })
    out.on('error', reject)
    if (typeof init.body === 'string') out.write(init.body)
    out.end()
  })
  const json = (status: number, value: unknown) => (res: ServerResponse) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
  }
  return {
    seen,
    http: { fetchImpl, resolveHost: async () => ['93.184.216.34'] },
    json,
    reset: (answer: (res: ServerResponse) => void = json(200, { ok: true })) => { seen.length = 0; reply = answer },
  }
}

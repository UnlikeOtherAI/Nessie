// eslint-disable-next-line no-restricted-imports -- TLS over a fixed local named pipe. Public requests use safeFetch.
import { request } from 'node:https'
import { isIP } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import type { RememberEndpoint } from './client.js'
import type { RememberConnection } from './connection.js'

/** One signed learning POST. The relay carries TLS bytes and never sees the delegation. */
export const postRememberPipe = (
  connection: RememberConnection,
  pipe: NonNullable<RememberConnection['localPipe']>,
  endpoint: RememberEndpoint,
  body: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response> => new Promise((resolve, reject) => {
  const url = new URL(`/v1/learning/${endpoint}`, connection.origin)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const req = request(url, {
    agent: false,
    ca: pipe.ca,
    checkServerIdentity: (_, certificate) => checkServerIdentity(hostname, certificate),
    headers,
    method: 'POST',
    rejectUnauthorized: true,
    servername: isIP(hostname) ? '' : hostname,
    signal,
    socketPath: pipe.path,
  }, async (response) => {
    try {
      const status = response.statusCode ?? 0
      if (status >= 300 && status < 400) throw new Error('Memory service redirect refused')
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of response) {
        size += chunk.length
        if (size > 16 * 1024 * 1024) throw new Error('Memory service response exceeds limit')
        chunks.push(chunk)
      }
      resolve(new Response(chunks.length ? Buffer.concat(chunks) : null, { status }))
    } catch (error) {
      response.destroy()
      reject(error)
    }
  })
  req.once('error', reject)
  req.end(body)
})

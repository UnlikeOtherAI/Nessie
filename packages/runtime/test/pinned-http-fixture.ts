import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import type { TestContext } from 'node:test'
import { Agent } from 'undici'

/** Exercise the production Undici transport against a test-owned HTTP peer. */
export const usePinnedHttpFixture = async (
  t: TestContext,
  respond: (url: URL, init: RequestInit) => Promise<Response>,
): Promise<void> => {
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const headers = new Headers()
      for (let index = 0; index < request.rawHeaders.length; index += 2) {
        headers.append(request.rawHeaders[index]!, request.rawHeaders[index + 1]!)
      }
      const result = await respond(new URL(request.url!, `https://${request.headers.host}`), {
        headers, method: request.method,
        ...(chunks.length ? { body: Buffer.concat(chunks).toString() } : {}),
      })
      response.writeHead(result.status, Object.fromEntries(result.headers))
      response.end(Buffer.from(await result.arrayBuffer()))
    } catch {
      // A responder's transport failure must reach the caller as a failed read.
      response.destroy()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const wireAgent = new Agent({
    connect: (_options, callback) => {
      const socket = connect({ host: '127.0.0.1', port })
      socket.once('connect', () => callback(null, socket))
      socket.once('error', (error) => callback(error, null))
    },
  })
  const dispatch = Agent.prototype.dispatch
  const replacement = t.mock.method(Agent.prototype, 'dispatch', function (options, handler) {
    return dispatch.call(wireAgent, options, handler)
  })
  t.after(async () => {
    replacement.mock.restore()
    await wireAgent.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
}

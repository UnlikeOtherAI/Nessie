import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import WebSocket from 'ws'
import * as Schema from 'effect/Schema'
import { ExecutorT3Routing, ExecutorT3Result } from '@nessie/executor-protocol/t3-session'
import { registerT3EnvironmentHttp } from '../../src/routes/t3-environment-http.js'
import { registerT3EnvironmentRpc } from '../../src/routes/t3-environment-rpc.js'
import type { T3GatewayBinding } from '@nessie/t3-session-gateway'
import type { T3GatewayIngress } from '../../src/services/t3-session-gateway/contracts.js'

export const route = Schema.decodeUnknownSync(ExecutorT3Routing)({
  transportVersion: 1, protocolVersion: 2, sourceRevision: '25bf84ab07f53f141c20239c63e383823a9d5ea0',
  executorId: randomUUID(), environmentId: 'mcp:environment/žluťoučký', connectionEpoch: '9007199254740993',
  runtimeGeneration: 'fixture-generation', correlationId: 'fixture-correlation', relayOrdinal: 0,
})
export const base = '/t3/environments/fixture-route'
export const protocolHeaders = { 'x-t3-orchestration-protocol': '2' }

export const finiteResult = (value: unknown) => {
  const checked = Schema.decodeUnknownSync(ExecutorT3Result)(value)
  if (checked.kind !== 'result') throw new Error('expected finite fixture')
  return checked
}
export const streamResult = (value: unknown) => {
  const checked = Schema.decodeUnknownSync(ExecutorT3Result)(value)
  if (checked.kind !== 'stream') throw new Error('expected stream fixture')
  return checked
}

/** Synthetic transport only. This fixture is never an authority or broker acceptance proof. */
export const wireFixture = async (
  t: TestContext, overrides: Partial<T3GatewayBinding> = {}, admission?: Partial<T3GatewayIngress>,
) => {
  const invalidation = new AbortController()
  let closed = 0
  const binding: T3GatewayBinding = {
    invalidated: invalidation.signal,
    current: async () => route,
    http: async () => { throw new Error('HTTP fixture not configured') },
    finite: async () => { throw new Error('RPC fixture not configured') },
    stream: async function* () { throw new Error('stream fixture not configured') },
    close: async () => { closed++ },
    ...overrides,
  }
  const ingress: T3GatewayIngress = { http: async () => binding, rpc: async () => binding, ...admission }
  const app = Fastify()
  await app.register(websocket)
  registerT3EnvironmentHttp(app, ingress)
  registerT3EnvironmentRpc(app, ingress)
  await app.ready()
  t.after(async () => { invalidation.abort(); await app.close() })
  return { app, binding, invalidation, closed: () => closed }
}

export const openWire = async (app: Awaited<ReturnType<typeof wireFixture>>['app']) => {
  const socket = await openWireSocket(app, `${base}/ws?orchestrationProtocol=2&frameParts=1`)
  const frames: string[] = []
  const waiters: Array<() => void> = []
  socket.on('message', (bytes: Buffer) => {
    frames.push(bytes.toString())
    waiters.splice(0).forEach(wake => wake())
  })
  socket.on('close', () => socket.terminate())
  return {
    socket, frames,
    waitFor: async (predicate: () => boolean) => {
      const timeout = AbortSignal.timeout(3000)
      while (!predicate()) {
        await new Promise<void>((resolve, reject) => {
          const abort = () => reject(new Error('wire fixture timed out'))
          timeout.addEventListener('abort', abort, { once: true })
          waiters.push(() => { timeout.removeEventListener('abort', abort); resolve() })
          if (timeout.aborted) abort()
        })
      }
    },
  }
}

/** A real IncomingMessage owns abort/disconnect events during admission.
 * injectWS supplies a plain request stub without those production events. */
export const openWireSocket = async (app: Awaited<ReturnType<typeof wireFixture>>['app'], path: string) => {
  if (!app.server.listening) await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP fixture')
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}${path}`)
  await new Promise<void>((resolve, reject) => {
    const opened = () => { socket.off('error', failed); resolve() }
    const failed = (error: Error) => { socket.off('open', opened); reject(error) }
    socket.once('open', opened)
    socket.once('error', failed)
  })
  return socket
}

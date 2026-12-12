import type { NessieConfig } from '@nessie/config'
import type { HumanAuthorityAdmission, EncryptionKeyRingInput } from '@nessie/runtime'
import { generateKeyPairSync } from 'node:crypto'
import type { TestContext } from 'node:test'

import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import type { PgListener, PgListenerHandler } from '@nessie/runtime'
import { LOCAL_INFERENCE_CHANNEL_PATH } from '@nessie/runtime'
import {
  LOCAL_INFERENCE_SOCKET_PATH, localInferenceSocketSignedBody, signLocalInferenceEnvelope,
} from '@nessie/local-inference-host'
import { LOCAL_INFERENCE_SOCKET_PURPOSE, type LocalInferenceSocketRequestKind } from '@nessie/schemas'

import { registerLocalInferenceAttemptRoutes } from '../src/routes/local-inference-attempt-routes.js'
import { createLocalInferenceRelayHub } from '../src/services/local-inference-wake.js'

export const KEY_RING = { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }
export const WORKER_SECRET = 'w'.repeat(40)

export const machineKeys = () => {
  const keys = generateKeyPairSync('ed25519')
  return {
    privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'),
    publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }
}

/** A listener a test drives by hand: what a replica's LISTEN would hand the hub. */
export const manualListener = (): PgListener & { emit: (channel: string, payload: string) => void } => {
  const handlers = new Map<string, Set<PgListenerHandler>>()
  return {
    subscribe(channel, handler) {
      const set = handlers.get(channel) ?? new Set()
      set.add(handler)
      handlers.set(channel, set)
      return () => { set.delete(handler) }
    },
    close: async () => undefined,
    emit: (channel, payload) => { for (const handler of handlers.get(channel) ?? []) handler(payload) },
  }
}

export const socketApp = async (t: TestContext, input: {
  prisma: unknown; listener?: PgListener; workerSecret?: string | null; config?: NessieConfig;
  humanAuthority?: HumanAuthorityAdmission; encryptionKeyRing?: EncryptionKeyRingInput
}) => {
  const app = Fastify()
  await app.register(websocket)
  const hub = createLocalInferenceRelayHub({
    listener: input.listener ?? manualListener(), prisma: input.prisma as never, reconcileIntervalMs: 3_600_000,
    workerSecret: input.workerSecret === undefined ? WORKER_SECRET : input.workerSecret,
  })
  registerLocalInferenceAttemptRoutes(app, {
    encryptionKeyRing: input.encryptionKeyRing ?? KEY_RING, localInferenceRelay: hub, prisma: input.prisma,
    config: input.config, humanAuthority: input.humanAuthority,
  } as never)
  await app.ready()
  t.after(async () => { await hub.close(); await app.close() })
  return { app, hub }
}

type Socket = Awaited<ReturnType<ReturnType<typeof Fastify>['injectWS']>>
type Message = Record<string, unknown> & { type: string }

/** Every message a socket receives, with a way to wait for the next matching one. */
const inbox = (socket: Socket) => {
  const received: Array<Message & { at: number }> = []
  const waiters: Array<{ match: (message: Message) => boolean; resolve: (message: Message) => void }> = []
  socket.on('message', (raw: Buffer) => {
    const message = { ...(JSON.parse(raw.toString()) as Message), at: Date.now() }
    received.push(message)
    for (const waiter of [...waiters]) {
      if (!waiter.match(message)) continue
      waiters.splice(waiters.indexOf(waiter), 1)
      waiter.resolve(message)
    }
  })
  const next = (match: (message: Message) => boolean, timeoutMs = 2_000): Promise<Message> => {
    const seen = received.find(match)
    if (seen) { received.splice(received.indexOf(seen), 1); return Promise.resolve(seen) }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No matching socket message arrived.')), timeoutMs)
      waiters.push({ match, resolve: (message) => {
        clearTimeout(timer)
        received.splice(received.indexOf(message as Message & { at: number }), 1)
        resolve(message)
      } })
    })
  }
  return { received, next }
}

/** A host on the socket: the handshake, then signed requests and frames for this connection. */
export const connectHost = async (app: Awaited<ReturnType<typeof socketApp>>['app'], identity: {
  challenge: string; hostId: string; organizationId: string; privateKey: string;
  connectionEpoch?: string; executorConnectionEpoch?: string
}) => {
  const socket = await app.injectWS(LOCAL_INFERENCE_SOCKET_PATH)
  const box = inbox(socket)
  const sequences = new Map<string, number>()
  const sign = (purpose: string, body: unknown, connectionId: string | null, sequence?: number) => {
    const next = sequence ?? (sequences.get(purpose) ?? 0) + 1
    sequences.set(purpose, Math.max(next, sequences.get(purpose) ?? 0))
    return signLocalInferenceEnvelope({
      body: connectionId === null ? body : localInferenceSocketSignedBody(connectionId, body),
      machinePrivateKey: identity.privateKey,
      header: {
        ...(identity.executorConnectionEpoch ? { executorConnectionEpoch: identity.executorConnectionEpoch } : {}),
        connectionEpoch: identity.connectionEpoch ?? '1', hostId: identity.hostId,
        organizationId: identity.organizationId, protocolVersion: 1, purpose: purpose as never,
        sentAt: new Date().toISOString(), sequence: next,
      },
    })
  }
  socket.send(JSON.stringify({
    type: 'connect', challenge: identity.challenge, envelope: sign('claim', { challenge: identity.challenge }, null),
  }))
  const connected = await box.next((message) => message.type === 'connected')
  const connectionId = String(connected.connectionId)
  let ids = 0
  return {
    socket,
    box,
    connectionId,
    send: (message: unknown) => socket.send(JSON.stringify(message)),
    request: async (kind: LocalInferenceSocketRequestKind, body: unknown) => {
      const id = ++ids
      socket.send(JSON.stringify({
        type: 'request', id, kind, body, envelope: sign(LOCAL_INFERENCE_SOCKET_PURPOSE[kind], body, connectionId),
      }))
      return box.next((message) => (message.type === 'response' || message.type === 'error') && message.id === id)
    },
    frameMessage: (frame: Record<string, unknown>, sequence?: number) => ({
      type: 'frame', frame, envelope: sign('frames', frame, connectionId, sequence),
    }),
  }
}

/** A worker's internal channel to this replica. */
export const connectWorker = async (app: Awaited<ReturnType<typeof socketApp>>['app'], secret = WORKER_SECRET) => {
  const socket = await app.injectWS(LOCAL_INFERENCE_CHANNEL_PATH, { headers: { authorization: `Bearer ${secret}` } })
  return { socket, box: inbox(socket), send: (message: unknown) => socket.send(JSON.stringify(message)) }
}

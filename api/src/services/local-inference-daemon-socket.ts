import { personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import { randomUUID, type KeyObject } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import type { WebSocket } from '@fastify/websocket'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import {
  localInferenceSocketSignedBody, parseLocalInferencePublicKey, verifyLocalInferenceEnvelope,
} from '@nessie/local-inference-host'
import {
  LOCAL_INFERENCE_SOCKET_BEAT_SECONDS, LOCAL_INFERENCE_SOCKET_PURPOSE, LOCAL_INFERENCE_SOCKET_REFUSED,
  LocalInferenceHostSocketMessageSchema, type LocalInferenceEnvelopePurpose, type LocalInferenceHostSocketMessage,
  type LocalInferenceServerSocketMessage, type LocalInferenceSignedEnvelope,
} from '@nessie/schemas'

import {
  classifyLocalInferenceHostSocket,
  type LocalInferenceDaemonAuthorization,
} from './local-inference-daemon-auth.js'
import { localInferenceEnvelopeIsFresh, openLocalInferenceDaemonSocket } from './local-inference-daemon-messages.js'
import { answerLocalInferenceDaemonRequest, type LocalInferencePublicationReceipt } from './local-inference-daemon-requests.js'
import type { LocalInferenceRelayHub } from './local-inference-wake.js'

const CONNECT_TIMEOUT_MS = 10_000
const PING_INTERVAL_MS = 15_000
const LEASE_RENEWAL_MS = 60_000
const MAX_MESSAGE_BYTES = 1024 * 1024
const MAX_PENDING_REQUESTS = 64
const MAX_BUFFERED_BYTES = 1024 * 1024

type Session = {
  authorization: LocalInferenceDaemonAuthorization
  connectionId: string
  machinePublicKey: KeyObject | string
  resourceId: string | null
}
type Tracked = { deadlineAt: number; dispatchFence: number; stamped: boolean; stopped: boolean }

export type LocalInferenceDaemonSocketDeps = {
  humanAuthority?: HumanAuthorityAdmission
  config?: NessieConfig
  encryptionKeyRing: EncryptionKeyRingInput
  hub: LocalInferenceRelayHub
  prisma: PrismaClient
  connectTimeoutMs?: number
  pingIntervalMs?: number
  /** Enabled when the connecting host declared beat support on upgrade. */
  beatEnabled?: boolean
  beatIntervalMs?: number
  publicationReceipt?: (receipt: LocalInferencePublicationReceipt & { hostId: string; organizationId: string;
    hostEpoch: number }) => void
}

const tuneTcpSocket = (socket: WebSocket): void => {
  const raw = (socket as unknown as {
    _socket?: {
      setNoDelay?: (noDelay?: boolean) => void
      setKeepAlive?: (enable?: boolean, initialDelay?: number) => void
    }
  })._socket
  raw?.setNoDelay?.(true)
  raw?.setKeepAlive?.(true, 15_000)
}

/**
 * One host's socket. Per-connection memory holds only the verified identity,
 * each purpose's sequence and the attempts live on this connection; every
 * durable fact stays in Postgres. A frame is verified and relayed here
 * without a database write; only the first frame of an attempt stamps it.
 */
export const attachLocalInferenceDaemonSocket = (socket: WebSocket, deps: LocalInferenceDaemonSocketDeps): void => {
  tuneTcpSocket(socket)
  let session: Session | null = null
  let opening = false
  let closed = false
  let alive = true
  let pending = 0
  let removeFromHub: (() => void) | null = null
  let beatTimer: ReturnType<typeof setTimeout> | null = null
  let connectTimer: ReturnType<typeof setTimeout> | null = null
  const sequences = new Map<LocalInferenceEnvelopePurpose, number>()
  const tracked = new Map<string, Tracked>()
  const lanes = new Map<string, Promise<void>>()
  const publicationOutcomes = new Set<string>()
  const beatEnabled = deps.beatEnabled === true
  const beatIntervalMs = deps.beatIntervalMs ?? LOCAL_INFERENCE_SOCKET_BEAT_SECONDS * 1_000

  const cleanup = (): void => {
    clearInterval(interval)
    if (connectTimer) clearTimeout(connectTimer)
    connectTimer = null
    if (beatTimer) clearTimeout(beatTimer)
    beatTimer = null
    removeFromHub?.()
    removeFromHub = null
    session = null
    tracked.clear()
  }

  const close = (code: number, reason: string): void => {
    if (closed) return
    closed = true
    cleanup()
    socket.close(code, reason)
  }
  const scheduleBeat = (): void => {
    if (!beatEnabled || closed || !session) return
    if (beatTimer) clearTimeout(beatTimer)
    beatTimer = setTimeout(() => send({ type: 'beat' }), beatIntervalMs)
    beatTimer.unref?.()
  }
  const send = (message: LocalInferenceServerSocketMessage): void => {
    if (closed || socket.readyState !== 1) return
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) { close(1013, 'Host is not reading.'); return }
    socket.send(JSON.stringify(message))
    scheduleBeat()
  }
  /** Tell the host once; an attempt it was never given is remembered as stopped too. */
  const stop = (attemptId: string, state: 'cancelled' | 'expired' | 'fenced'): void => {
    const attempt = tracked.get(attemptId)
    if (attempt?.stopped) return
    if (attempt) attempt.stopped = true
    else {
      const deadlineAt = Date.now() + LEASE_RENEWAL_MS
      tracked.set(attemptId, { deadlineAt, dispatchFence: 0, stamped: true, stopped: true })
    }
    send({ type: 'control', attemptId, state })
  }

  /** Signature, identity, freshness and this connection's sequence: no database access. */
  const verified = (purpose: LocalInferenceEnvelopePurpose, body: unknown, envelope: LocalInferenceSignedEnvelope) => {
    if (!session) return false
    const { authorization } = session
    const host = authorization.host
    if (envelope.purpose !== purpose || envelope.hostId !== host.id
      || envelope.organizationId !== host.organizationId
      || BigInt(envelope.connectionEpoch) !== BigInt(host.connectionEpoch)
      || (envelope.executorConnectionEpoch ?? null) !== authorization.executorConnectionEpoch
      || !localInferenceEnvelopeIsFresh(envelope)) return false
    if (envelope.sequence <= (sequences.get(purpose) ?? 0)) return false
    const signed = localInferenceSocketSignedBody(session.connectionId, body)
    if (!verifyLocalInferenceEnvelope({
      body: signed, envelope, machinePublicKey: session.machinePublicKey, envelopePrevalidated: true,
    }).ok) return false
    sequences.set(purpose, envelope.sequence)
    return true
  }

  const inLane = (lane: string, work: () => Promise<void>): void => {
    const previous = lanes.get(lane) ?? Promise.resolve()
    const next = previous.then(work).catch((error: unknown) => {
      console.error('[local-inference] host socket message failed:', error instanceof Error ? error.message : String(error))
      close(1011, 'Local inference message failed.')
    })
    lanes.set(lane, next)
  }

  const connect = async (message: Extract<LocalInferenceHostSocketMessage, { type: 'connect' }>): Promise<void> => {
    const authorization = await openLocalInferenceDaemonSocket(deps.prisma, message, deps.config, deps.humanAuthority)
    if (!authorization || closed) { close(LOCAL_INFERENCE_SOCKET_REFUSED, 'Local host unavailable.'); return }
    const [host, live] = await Promise.all([
      deps.prisma.localInferenceHost.findUnique({
        where: { id: authorization.host.id }, select: { inferenceResourceId: true },
      }),
      // Attempts this host already holds stay relayable across a dropped socket.
      deps.prisma.localInferenceAttempt.findMany({
        where: { hostId: authorization.host.id, state: { in: ['leased', 'accepted'] } },
        select: { deadlineAt: true, dispatchFence: true, firstFrameAt: true, id: true },
      }),
    ])
    if (closed) return
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null }
    for (const attempt of live) {
      tracked.set(attempt.id, { deadlineAt: attempt.deadlineAt.getTime(), dispatchFence: attempt.dispatchFence,
        stamped: attempt.firstFrameAt !== null, stopped: false })
    }
    let machinePublicKey: KeyObject | string
    try {
      machinePublicKey = parseLocalInferencePublicKey(authorization.machinePublicKey)
    } catch {
      machinePublicKey = authorization.machinePublicKey
    }
    session = {
      authorization, connectionId: randomUUID(), machinePublicKey, resourceId: host?.inferenceResourceId ?? null,
    }
    removeFromHub = deps.hub.addHost({
      connectionEpoch: authorization.host.connectionEpoch,
      hostId: authorization.host.id,
      organizationId: authorization.host.organizationId,
      resourceId: () => session?.resourceId ?? null,
      push: send,
      stop,
      trackedAttemptIds: () => [...tracked.keys()],
      close,
    })
    send({
      type: 'connected', connectionEpoch: String(authorization.host.connectionEpoch),
      connectionId: session.connectionId, serverTime: new Date().toISOString(),
      ...(beatEnabled ? { beatSeconds: Math.max(5, Math.min(60, Math.round(beatIntervalMs / 1_000))) } : {}),
    })
  }

  const relay = (message: Extract<LocalInferenceHostSocketMessage, { type: 'frame' }>): void => {
    const { frame } = message
    const attempt = tracked.get(frame.attemptId)
    const now = Date.now()
    if (!attempt || attempt.dispatchFence !== frame.dispatchFence || attempt.stopped || attempt.deadlineAt <= now) {
      // Dropped, never stored: the host stops, and the sealed receipt decides.
      stop(frame.attemptId, attempt && attempt.deadlineAt <= now ? 'expired' : 'fenced')
      return
    }
    if (!attempt.stamped && session) {
      attempt.stamped = true
      const hostId = session.authorization.host.id
      void deps.prisma.localInferenceAttempt.updateMany({
        where: { dispatchFence: frame.dispatchFence, firstFrameAt: null, hostId, id: frame.attemptId },
        data: { firstFrameAt: new Date(now) },
      }).catch(() => undefined)
    }
    deps.hub.frames.publish({
      attemptId: frame.attemptId, data: frame.data, dispatchFence: frame.dispatchFence,
      final: frame.final, sequence: frame.sequence,
    })
  }

  const request = (message: Extract<LocalInferenceHostSocketMessage, { type: 'request' }>): void => {
    const current = session
    if (!current) return
    if (++pending > MAX_PENDING_REQUESTS) { close(1008, 'Too many pending requests.'); return }
    inLane(message.kind, async () => {
      try {
        const answer = await answerLocalInferenceDaemonRequest({
          authorization: current.authorization, encryptionKeyRing: deps.encryptionKeyRing, prisma: deps.prisma,
          config: deps.config, envelope: message.envelope, humanAuthority: deps.humanAuthority,
          publicationReceipt: (receipt) => {
            if (publicationOutcomes.has(receipt.outcome)) return
            publicationOutcomes.add(receipt.outcome)
            deps.publicationReceipt?.({ ...receipt, hostId: current.authorization.host.id,
              organizationId: current.authorization.host.organizationId,
              hostEpoch: current.authorization.host.connectionEpoch })
          },
          resourceId: () => current.resourceId,
          setResourceId: (resourceId) => { current.resourceId = resourceId },
          track: (attempt) => {
            tracked.set(attempt.attemptId, { deadlineAt: Date.parse(attempt.deadlineAt),
              dispatchFence: attempt.dispatchFence, stamped: false, stopped: false })
          },
          untrack: (attemptId) => { tracked.delete(attemptId) },
        }, message.kind, message.body, message.envelope.sequence)
        if ('data' in answer) send({ type: 'response', id: message.id, data: answer.data })
        else {
          send({ type: 'error', id: message.id, code: answer.code, status: answer.status })
          if (answer.close) close(LOCAL_INFERENCE_SOCKET_REFUSED, 'Local host unavailable.')
        }
      } catch (error) {
        if (!personalInferenceAuthorityIsUnavailable(error)) throw error
        send({ type: 'error', id: message.id, code: 'PERSONAL_INFERENCE_AUTHORITY_UNAVAILABLE', status: 503 })
      } finally { pending -= 1 }
    })
  }

  connectTimer = setTimeout(() => {
    connectTimer = null
    if (!session) close(LOCAL_INFERENCE_SOCKET_REFUSED, 'Connect expected.')
  }, deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS)
  connectTimer.unref?.()

  socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[], binary: boolean) => {
    const bytes = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as Buffer)
    if (closed) return
    if (binary || bytes.byteLength > MAX_MESSAGE_BYTES) { close(1009, 'Message refused.'); return }
    let value: unknown
    try { value = JSON.parse(bytes.toString('utf8')) } catch { close(1007, 'Malformed message.'); return }
    const parsed = LocalInferenceHostSocketMessageSchema.safeParse(value)
    if (!parsed.success) { close(1008, 'Malformed message.'); return }
    alive = true
    const message = parsed.data
    if (message.type === 'connect') {
      if (session || opening) { close(1008, 'Already connected.'); return }
      opening = true
      inLane('connect', () => connect(message))
      return
    }
    if (!session) { close(1008, 'Connect first.'); return }
    const purpose = LOCAL_INFERENCE_SOCKET_PURPOSE[message.type === 'frame' ? 'frame' : message.kind]
    const body = message.type === 'frame' ? message.frame : message.body
    if (!verified(purpose, body, message.envelope)) {
      if (message.type === 'request') send({ type: 'error', id: message.id, code: 'LOCAL_HOST_UNAVAILABLE', status: 404 })
      return
    }
    if (message.type === 'frame') relay(message)
    else request(message)
  })

  // Liveness is the socket's own ping. A host generating on an accepted
  // attempt keeps its delivery lease while its socket answers; nothing else
  // has to ask, and an idle host costs no database write here.
  const interval = setInterval(() => {
    if (!alive) { closed = true; cleanup(); socket.terminate(); return }
    alive = false
    socket.ping()
  }, deps.pingIntervalMs ?? PING_INTERVAL_MS)
  interval.unref()
  socket.on('pong', () => {
    alive = true
    const current = session
    const now = Date.now()
    for (const [attemptId, attempt] of tracked) if (attempt.deadlineAt <= now) tracked.delete(attemptId)
    const live = [...tracked].filter(([, attempt]) => !attempt.stopped).map(([attemptId]) => attemptId)
    if (!current) return
    void (async () => {
      const activeHost = await deps.prisma.localInferenceHost.findFirst({
        where: { id: current.authorization.host.id },
        select: { id: true, revokedAt: true, connectionEpoch: true, role: true, cliWithdrawnAt: true },
      })
      if (classifyLocalInferenceHostSocket(activeHost, current.authorization.host.connectionEpoch) === 'closed') {
        close(LOCAL_INFERENCE_SOCKET_REFUSED, 'Local inference host session was revoked or superseded.')
        return
      }
      if (live.length === 0) return
      await deps.prisma.localInferenceAttempt.updateMany({
        where: {
          hostId: current.authorization.host.id,
          hostEpoch: current.authorization.host.connectionEpoch,
          id: { in: live },
          leaseExpiresAt: { gt: new Date(now) },
          state: 'accepted',
        },
        data: { leaseExpiresAt: new Date(now + LEASE_RENEWAL_MS) },
      })
    })().catch(() => undefined)
  })
  socket.on('error', () => close(1011, 'Socket error.'))
  socket.on('close', () => {
    closed = true
    cleanup()
  })
}

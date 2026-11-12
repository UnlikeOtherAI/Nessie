import { personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import type { WebSocket } from '@fastify/websocket'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import { localInferenceSocketSignedBody, verifyLocalInferenceEnvelope } from '@nessie/local-inference-host'
import {
  LOCAL_INFERENCE_SOCKET_PURPOSE, LOCAL_INFERENCE_SOCKET_REFUSED, LocalInferenceHostSocketMessageSchema,
  type LocalInferenceEnvelopePurpose, type LocalInferenceHostSocketMessage, type LocalInferenceServerSocketMessage,
  type LocalInferenceSignedEnvelope,
} from '@nessie/schemas'

import { executorLocalInferenceDaemonStillAuthorized, refreshLocalInferenceDaemonAuthorization,
  type LocalInferenceDaemonAuthorization }
  from './local-inference-daemon-auth.js'
import { localInferenceEnvelopeIsFresh, openLocalInferenceDaemonSocket } from './local-inference-daemon-messages.js'
import { answerLocalInferenceDaemonRequest, type LocalInferencePublicationReceipt } from './local-inference-daemon-requests.js'
import type { LocalInferenceRelayHub } from './local-inference-wake.js'

const PING_INTERVAL_MS = 20_000
const LEASE_RENEWAL_MS = 60_000
const MAX_MESSAGE_BYTES = 1024 * 1024
const MAX_PENDING_REQUESTS = 64
const MAX_BUFFERED_BYTES = 1024 * 1024

type Session = {
  authorization: LocalInferenceDaemonAuthorization
  connectionId: string
  resourceId: string | null
}
type Tracked = { deadlineAt: number; dispatchFence: number; stamped: boolean; stopped: boolean }

export type LocalInferenceDaemonSocketDeps = {
  humanAuthority?: HumanAuthorityAdmission
  config?: NessieConfig
  encryptionKeyRing: EncryptionKeyRingInput
  hub: LocalInferenceRelayHub
  prisma: PrismaClient
  pingIntervalMs?: number
  publicationReceipt?: (receipt: LocalInferencePublicationReceipt & { hostId: string; organizationId: string;
    hostEpoch: number }) => void
}

/**
 * One host's socket. Per-connection memory holds only the verified identity,
 * each purpose's sequence and the attempts live on this connection; every
 * durable fact stays in Postgres. Each frame rechecks current host and attempt
 * fences; only the first frame of an attempt stamps it.
 */
export const attachLocalInferenceDaemonSocket = (socket: WebSocket, deps: LocalInferenceDaemonSocketDeps): void => {
  let session: Session | null = null
  let opening = false
  let closed = false
  let alive = true
  let pending = 0
  let removeFromHub: (() => void) | null = null
  const sequences = new Map<LocalInferenceEnvelopePurpose, number>()
  const tracked = new Map<string, Tracked>()
  const lanes = new Map<string, Promise<void>>()
  const publicationOutcomes = new Set<string>()

  const close = (code: number, reason: string): void => {
    if (closed) return
    closed = true
    socket.close(code, reason)
  }
  const send = (message: LocalInferenceServerSocketMessage): void => {
    if (closed || socket.readyState !== 1) return
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) { close(1013, 'Host is not reading.'); return }
    socket.send(JSON.stringify(message))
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
    const { machinePublicKey } = authorization
    if (!verifyLocalInferenceEnvelope({ body: signed, envelope, machinePublicKey }).ok) return false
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
    const host = await deps.prisma.localInferenceHost.findUnique({
      where: { id: authorization.host.id }, select: { inferenceResourceId: true },
    })
    // Attempts this host already holds stay relayable across a dropped socket.
    const live = await deps.prisma.localInferenceAttempt.findMany({
      where: { hostId: authorization.host.id, hostEpoch: authorization.host.connectionEpoch,
        state: { in: ['leased', 'accepted'] } },
      select: { deadlineAt: true, dispatchFence: true, firstFrameAt: true, id: true },
    })
    if (closed) return
    for (const attempt of live) {
      tracked.set(attempt.id, { deadlineAt: attempt.deadlineAt.getTime(), dispatchFence: attempt.dispatchFence,
        stamped: attempt.firstFrameAt !== null, stopped: false })
    }
    session = { authorization, connectionId: randomUUID(), resourceId: host?.inferenceResourceId ?? null }
    removeFromHub = deps.hub.addHost({
      hostId: authorization.host.id,
      organizationId: authorization.host.organizationId,
      resourceId: () => session?.resourceId ?? null,
      push: send,
      stop,
      trackedAttemptIds: () => [...tracked.keys()],
      close,
    })
    send({ type: 'connected', connectionEpoch: String(authorization.host.connectionEpoch),
      connectionId: session.connectionId, serverTime: new Date().toISOString() })
  }

  const relay = async (message: Extract<LocalInferenceHostSocketMessage, { type: 'frame' }>): Promise<void> => {
    if (closed) return
    const { frame } = message
    const attempt = tracked.get(frame.attemptId)
    const now = Date.now()
    if (!attempt || attempt.dispatchFence !== frame.dispatchFence || attempt.stopped || attempt.deadlineAt <= now) {
      // Dropped, never stored: the host stops, and the sealed receipt decides.
      stop(frame.attemptId, attempt && attempt.deadlineAt <= now ? 'expired' : 'fenced')
      return
    }
    const current = session
    if (!current) return
    const authorization = await refreshLocalInferenceDaemonAuthorization(deps.prisma, current.authorization, deps)
    const allowed = await deps.prisma.$transaction(async tx => {
      if (!authorization || !await executorLocalInferenceDaemonStillAuthorized(tx, authorization)) return false
      const where = { id: frame.attemptId, hostId: current.authorization.host.id,
        hostEpoch: current.authorization.host.connectionEpoch, dispatchFence: frame.dispatchFence,
        state: { in: ['leased', 'accepted'] }, deadlineAt: { gt: new Date(now) },
        leaseExpiresAt: { gt: new Date(now) }, run: { status: 'running' as const, cancelRequestedAt: null } }
      if (!await tx.localInferenceAttempt.findFirst({ where, select: { id: true } })) return false
      if (!attempt.stamped) await tx.localInferenceAttempt.updateMany({
        where: { ...where, firstFrameAt: null }, data: { firstFrameAt: new Date(now) },
      })
      return true
    })
    if (!allowed || closed || attempt.stopped) { stop(frame.attemptId, 'fenced'); return }
    attempt.stamped = true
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

  socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[], binary: boolean) => {
    const bytes = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as Buffer)
    if (closed) return
    if (binary || bytes.byteLength > MAX_MESSAGE_BYTES) { close(1009, 'Message refused.'); return }
    let value: unknown
    try { value = JSON.parse(bytes.toString('utf8')) } catch { close(1007, 'Malformed message.'); return }
    const parsed = LocalInferenceHostSocketMessageSchema.safeParse(value)
    if (!parsed.success) { close(1008, 'Malformed message.'); return }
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
    if (message.type === 'frame') {
      if (++pending > MAX_PENDING_REQUESTS) { close(1008, 'Too many pending frames.'); return }
      inLane('frames', async () => {
        try { await relay(message) } finally { pending -= 1 }
      })
    } else request(message)
  })

  // Liveness is the socket's own ping. A host generating on an accepted
  // attempt keeps its delivery lease while its socket answers; nothing else
  // has to ask, and an idle host costs no database write here.
  const interval = setInterval(() => {
    if (!alive) { socket.terminate(); return }
    alive = false
    socket.ping()
  }, deps.pingIntervalMs ?? PING_INTERVAL_MS)
  interval.unref()
  socket.on('pong', () => {
    alive = true
    const current = session
    const now = Date.now()
    for (const [attemptId, attempt] of tracked) if (attempt.deadlineAt <= now) tracked.delete(attemptId)
    const live = [...tracked].filter(([, attempt]) => !attempt.stopped)
      .map(([id, attempt]) => ({ id, dispatchFence: attempt.dispatchFence }))
    if (!current || live.length === 0) return
    inLane('lease', async () => {
      const now = Date.now()
      const authorization = await refreshLocalInferenceDaemonAuthorization(deps.prisma, current.authorization, deps)
      const renewed = await deps.prisma.$transaction(async tx => {
        if (!authorization || !await executorLocalInferenceDaemonStillAuthorized(tx, authorization)) return false
        const renewed = await tx.localInferenceAttempt.updateMany({
          where: { hostId: current.authorization.host.id, hostEpoch: current.authorization.host.connectionEpoch,
            OR: live, leaseExpiresAt: { gt: new Date(now) }, deadlineAt: { gt: new Date(now) },
            state: 'accepted', run: { status: 'running', cancelRequestedAt: null } },
          data: { leaseExpiresAt: new Date(now + LEASE_RENEWAL_MS) },
        })
        return renewed.count > 0
      })
      if (!renewed) for (const { id } of live) stop(id, 'fenced')
    })
  })
  socket.on('error', () => close(1011, 'Socket error.'))
  socket.on('close', () => {
    closed = true
    clearInterval(interval)
    removeFromHub?.()
    removeFromHub = null
    session = null
    tracked.clear()
  })
}

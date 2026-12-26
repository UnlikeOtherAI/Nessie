import type { PrismaClient } from '@prisma/client'
import type { WebSocket } from '@fastify/websocket'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { KELPIE_HEARTBEAT_MS, KELPIE_MAX_FRAME_BYTES, KELPIE_LIVENESS_MS,
  KelpieHelloSchema, KelpieNativeFrameSchema, type KelpieServerFrame } from '@nessie/schemas'
import { claimKelpieConnection, disconnectKelpieConnection, pollKelpieCommands, recordKelpieEvent,
  touchKelpieConnection, type KelpieConnection, type KelpieTerminalHook } from '@nessie/runtime/kelpie'
import { validateKelpieTicket, type KelpieTicketIdentity } from './kelpie-ticket.js'

export type KelpieSocketDeps = {
  prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput; onTerminal: KelpieTerminalHook;
  validateTicket?: (ticket: string) => Promise<KelpieTicketIdentity>;
  onAuthenticated?: () => boolean;
  authorizeDispatch: (jobId: string) => Promise<boolean>;
}
/** Per-socket memory carries only a credential, serialization and liveness; all jobs/fences live in Postgres. */
export const attachKelpieSocket = (socket: WebSocket, deps: KelpieSocketDeps): void => {
  const validate = deps.validateTicket ?? validateKelpieTicket
  let connection: KelpieConnection | null = null
  let identity: KelpieTicketIdentity | null = null
  let ticket = ''
  let validatedAt = 0
  let lastHeartbeatAt = Date.now()
  let helloReceived = false
  let closed = false
  let queued = 0
  let chain: Promise<void> = Promise.resolve()
  const send = (frame: KelpieServerFrame) => {
    if (closed || socket.readyState !== 1) return
    const bytes = JSON.stringify(frame)
    if (Buffer.byteLength(bytes) > KELPIE_MAX_FRAME_BYTES || socket.bufferedAmount > 2 * KELPIE_MAX_FRAME_BYTES) {
      close(1009)
      return
    }
    socket.send(bytes)
  }
  const close = (code = 1008) => { if (!closed) { closed = true; socket.close(code, 'Kelpie connection ended.') } }
  const ownerMatches = (next: KelpieTicketIdentity) => !identity
    || next.issuer === identity.issuer && next.subject === identity.subject && next.source === identity.source
  const revalidate = async (force = false) => {
    if (!identity || identity.expiresAt <= Date.now()) throw new Error('Expired')
    if (force || Date.now() - validatedAt >= 25_000) {
      const next = await validate(ticket)
      if (!ownerMatches(next)) throw new Error('Changed identity')
      identity = next
      validatedAt = Date.now()
    }
  }
  const enqueue = (action: () => Promise<void>) => {
    if (closed) return
    if (++queued > 32) { close(1008); return }
    chain = chain.then(async () => { if (!closed) await action() }).catch(() => close(1008)).finally(() => { queued-- })
  }
  socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[], binary: boolean) => {
    const bytes = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as Buffer)
    if (binary || bytes.byteLength > KELPIE_MAX_FRAME_BYTES) { close(1009); return }
    enqueue(async () => {
      const value: unknown = JSON.parse(bytes.toString())
      if (!connection) {
        helloReceived = true
        const hello = KelpieHelloSchema.parse(value)
        const next = await validate(hello.ticket)
        if (hello.capabilities.includes('browser.present.v1') && (next.source !== 'embedded'
          || !['macos', 'windows'].includes(hello.platform))) throw new Error('Embedded desktop required')
        if (closed) return
        if (deps.onAuthenticated && !deps.onAuthenticated()) {
          close(1008)
          return
        }
        identity = next; ticket = hello.ticket; validatedAt = Date.now()
        connection = await claimKelpieConnection(deps.prisma, next, hello)
        if (closed) {
          await disconnectKelpieConnection(deps.prisma, connection.deviceId, connection.generation)
          return
        }
        lastHeartbeatAt = Date.now()
        send({ type: 'welcome', protocol: 1, ...connection, heartbeatMs: KELPIE_HEARTBEAT_MS,
          maxFrameBytes: KELPIE_MAX_FRAME_BYTES })
        return
      }
      const frame = KelpieNativeFrameSchema.parse(value)
      if (frame.generation !== connection.generation) throw new Error('Obsolete generation')
      if (frame.type === 'auth') {
        const next = await validate(frame.ticket)
        if (!ownerMatches(next)) throw new Error('Changed identity')
        identity = next; ticket = frame.ticket; validatedAt = Date.now()
      } else {
        await revalidate()
        if (frame.type === 'heartbeat') {
          if (!await touchKelpieConnection(deps.prisma, { ...connection,
            lifecycle: frame.lifecycle, modelReady: frame.modelReady,
            modelInstalled: frame.modelInstalled, modelCapabilities: frame.modelCapabilities })) {
            throw new Error('Obsolete generation')
          }
          lastHeartbeatAt = Date.now()
          if (frame.lifecycle === 'signed_out') close(1000)
        } else {
          await recordKelpieEvent(deps.prisma, deps.encryptionKeyRing, connection, frame, deps.onTerminal)
          send({ type: 'ack', generation: connection.generation, jobId: frame.jobId,
            attemptId: frame.attemptId, seq: frame.seq })
        }
      }
    })
  })
  const interval = setInterval(() => {
    if (identity && identity.expiresAt <= Date.now()) { close(); return }
    const livenessWindowMs = connection ? KELPIE_LIVENESS_MS : helloReceived ? 15_000 : 4_000
    if (Date.now() - lastHeartbeatAt > livenessWindowMs) { close(); return }
    enqueue(async () => {
      if (!connection) return
      await revalidate()
      const commands = await pollKelpieCommands(deps.prisma, deps.encryptionKeyRing, connection)
      if (!commands) { close(); return }
      for (const command of commands) {
        if (command.type === 'command' && !await deps.authorizeDispatch(command.jobId)) continue
        // Team/source authorization may await network I/O. Recheck the ticket
        // after it, for each command, so a long batch cannot outlive authority.
        await revalidate(true)
        send(command)
      }
    })
  }, 2000)
  interval.unref()
  socket.on('error', () => close())
  socket.on('close', () => {
    closed = true; ticket = ''; identity = null; clearInterval(interval)
    if (connection) void disconnectKelpieConnection(deps.prisma, connection.deviceId, connection.generation)
      .catch(() => undefined)
  })
}

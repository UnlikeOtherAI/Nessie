import { randomUUID } from 'node:crypto'
import { ImapError, readMailboxStatus, watchMailboxChanges, type MailboxStatus } from '@nessie/agent-mail'
import { enqueueQueueJob } from '@nessie/db'
import type { PgRealtimeTransport, EncryptionKeyRingInput } from '@nessie/runtime'
import { COMMS_ENDPOINT_SYNC_TOPIC, parseOrganizationId, parseTeamId, parseUserId } from '@nessie/schemas'
import {
  authorizeMailEvents, expectReturnedMail,
  mailboxDialOptions, mailboxEndpointsFor, markMailboxNeedsReauthorization,
  type MailboxConnectionRow,
} from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'
import { reconcileMailboxFolderArrivals } from './mail-folder-arrivals.js'
import type { MailFolderArrivalDependencies } from './mail-folder-arrivals.js'
import type { MailboxArrival } from './mailbox-arrivals.js'

const LEASE_MS = 90_000
const TICK_MS = 30_000
export const authorizeMailboxRead = (
  deps: Pick<Deps, 'prisma' | 'resolveEntitlements' | 'humanAuthorityAdmission'>, row: MailboxConnectionRow,
) => authorizeMailEvents(deps.prisma, { organizationId: row.organizationId,
  userId: row.ownerUserId ?? row.createdByUserId, teamId: row.teamId,
  requireManager: row.ownerUserId === null, sourceOrigin: row.authorizationOrigin,
}, deps.resolveEntitlements, { humanAuthority: deps.humanAuthorityAdmission })

type Deps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  realtimeTransport: Pick<PgRealtimeTransport, 'publishWs'>
  abortSignal: AbortSignal
  watch?: typeof watchMailboxChanges
  readStatus?: typeof readMailboxStatus
  listFolders?: MailFolderArrivalDependencies['listFolders']
  onArrival?: (tx: Prisma.TransactionClient, input: MailboxArrival) => Promise<void>
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  resolveEntitlements?: typeof import('@nessie/runtime').resolveLiveEntitlementDecision
}

const listenerIdentity = (row: MailboxConnectionRow): string => JSON.stringify([
  row.ownerUserId, row.ownershipRevision, row.authorizationOrigin, row.teamId, row.username, row.imapHost, row.imapPort,
  row.imapSecurity, row.lastVerifiedAt, row.pollIntervalMinutes,
])

export const mailPollIntervalMs = (minutes: number | null): number => (minutes ?? 10) * 60_000

/** Candidates only: each renewal consumes the mailbox original authority through authorize. */
export const mailboxEventEligibility = {
  status: 'active' as const,
  OR: [
    { ownerUserId: { not: null } },
    { ownerUserId: null, teamId: { not: null } },
  ],
}

/** Status changes invalidate provider-live mail and wake only explicitly enrolled Clients. */
export const recordMailboxStatus = async (
  deps: Pick<Deps, 'prisma' | 'realtimeTransport' | 'resolveEntitlements' | 'humanAuthorityAdmission' | 'onArrival'>,
  connection: MailboxConnectionRow,
  claimId: string,
  status: MailboxStatus,
  reconcile = false,
): Promise<void> => {
  const fingerprint = JSON.stringify(status)
  const now = new Date()
  const current = await deps.prisma.mailboxConnection.findFirst({
    where: { id: connection.id, eventClaimId: claimId, eventLeaseUntil: { gt: now }, ...mailboxEventEligibility },
  })
  if (!current || listenerIdentity(current) !== listenerIdentity(connection)
    || await authorizeMailboxRead(deps, current) !== 'allowed') return
  const eventId = randomUUID()
  const changed = await deps.prisma.$transaction(async (tx) => {
    const writeAt = new Date()
    const written = await tx.mailboxConnection.updateMany({
      where: {
        id: connection.id, eventClaimId: claimId, eventLeaseUntil: { gt: writeAt },
        ownerUserId: current.ownerUserId, ownershipRevision: current.ownershipRevision,
        teamId: current.teamId, lastVerifiedAt: current.lastVerifiedAt,
        username: current.username, imapHost: current.imapHost, imapPort: current.imapPort,
        imapSecurity: current.imapSecurity, pollIntervalMinutes: current.pollIntervalMinutes,
        mailStatus: current.mailStatus, ...mailboxEventEligibility,
      },
      data: { mailStatus: fingerprint, lastMailCheckAt: writeAt,
        ...(reconcile ? { lastMailReconciledAt: writeAt } : {}) },
    })
    if (written.count !== 1 || current.mailStatus === null || current.mailStatus === fingerprint) return false
    const previous = JSON.parse(current.mailStatus) as MailboxStatus
    if (previous.uidNext !== status.uidNext) await expectReturnedMail(tx, current.id, writeAt)
    const userId = current.ownerUserId ?? current.createdByUserId
    if (deps.onArrival && userId && status.uidValidity !== null && previous.uidValidity === status.uidValidity
      && previous.uidNext !== null && status.uidNext !== null && status.uidNext > previous.uidNext) {
      await deps.onArrival(tx, { organizationId: current.organizationId, accountId: current.id,
        source: 'mailbox', userId, teamId: current.teamId, receiptId: eventId,
        uidFrom: previous.uidNext, uidUntil: status.uidNext, uidValidity: status.uidValidity })
    }
    const endpoint = await tx.commsEndpoint.findFirst({
      where: {
        mailboxConnectionId: connection.id, status: { in: ['active', 'read_only'] },
        monitorUserId: { not: null },
      },
      select: { id: true },
    })
    if (endpoint) await enqueueQueueJob(tx, {
      topic: COMMS_ENDPOINT_SYNC_TOPIC,
      payload: { endpointId: endpoint.id },
      idempotencyKey: `mail-arrival:${connection.id}:${eventId}`,
    })
    return true
  })
  if (!changed) return
  const organizationId = parseOrganizationId(connection.organizationId)
  const scopes = current.ownerUserId
    ? [{ kind: 'user' as const, organizationId, userId: parseUserId(current.ownerUserId) }]
    : current.teamId
      ? [{ kind: 'team' as const, organizationId, teamId: parseTeamId(current.teamId) }]
      : []
  if (scopes.length > 0) await deps.realtimeTransport.publishWs(scopes, {
    event: 'mail.changed', data: { accountId: connection.id, source: 'mailbox' },
  })
}

/** Each process owns only DB-leased sockets; another replica recovers a crashed holder. */
export const startMailArrivalEvents = (deps: Deps): { stop: () => void; tick: () => Promise<void> } => {
  const listeners = new Map<string, { claimId: string; controller: AbortController; row: MailboxConnectionRow;
    leaseTimer: ReturnType<typeof setTimeout> }>()
  const readAuthority = async (row: MailboxConnectionRow, claimId: string) => {
    const current = await deps.prisma.mailboxConnection.findFirst({
      where: { id: row.id, eventClaimId: claimId, eventLeaseUntil: { gt: new Date() }, ...mailboxEventEligibility },
    })
    if (!current || listenerIdentity(current) !== listenerIdentity(row)
      || await authorizeMailboxRead(deps, current) !== 'allowed') throw new Error('Mailbox read authority ended')
  }
  let busy = false
  let stopped = false
  const release = async (id: string, claimId: string, retryAt: Date) => {
    await deps.prisma.mailboxConnection.updateMany({
      where: { id, eventClaimId: claimId },
      data: { eventClaimId: null, eventLeaseUntil: null, eventRetryAt: retryAt },
    })
  }
  const launch = (row: MailboxConnectionRow, claimId: string) => {
    const controller = new AbortController()
    const leaseTimer = setTimeout(() => controller.abort(),
      Math.max(0, (row.eventLeaseUntil?.getTime() ?? Date.now()) - Date.now()))
    leaseTimer.unref()
    listeners.set(row.id, { claimId, controller, row, leaseTimer })
    void (async () => {
      let retryMs = 60_000
      try {
        if (await authorizeMailboxRead(deps, row) !== 'allowed') return
        const endpoints = await mailboxEndpointsFor(deps.prisma, row, deps.encryptionKeyRing)
        let firstStatus = true
        await (deps.watch ?? watchMailboxChanges)(endpoints, mailboxDialOptions(), {
          signal: controller.signal,
          beforeRead: () => readAuthority(row, claimId),
          onStatus: async (status) => {
            if (firstStatus) await reconcileMailboxFolderArrivals({
              ...deps, authorize: (current) => authorizeMailboxRead(deps, current),
            }, { connection: row, claimId, endpoints, signal: controller.signal,
              beforeRead: () => readAuthority(row, claimId) })
            await recordMailboxStatus(deps, row, claimId, status, firstStatus)
            firstStatus = false
          },
          onMode: async (mode) => {
            retryMs = mailPollIntervalMs(row.pollIntervalMinutes)
            await deps.prisma.mailboxConnection.updateMany({
              where: { id: row.id, eventClaimId: claimId, ownershipRevision: row.ownershipRevision },
              data: { eventMode: mode },
            })
          },
        })
      } catch (error) {
        retryMs = 60_000
        if (!controller.signal.aborted && error instanceof ImapError && error.kind === 'auth') {
          await markMailboxNeedsReauthorization(deps.prisma, row.id, row)
        }
        // Provider responses and credentials are never logged. The poll remains
        // available after a network failure, and reconnects retry independently.
      } finally {
        clearTimeout(listeners.get(row.id)?.leaseTimer)
        listeners.delete(row.id)
        await release(row.id, claimId, new Date(Date.now() + retryMs))
      }
    })().catch(() => { /* A failed DB release is recovered by lease expiry. */ })
  }
  const tick = async () => {
    if (busy || stopped || deps.abortSignal.aborted) return
    busy = true
    try {
      for (const [id, listener] of listeners) {
        const now = new Date()
        const current = await deps.prisma.mailboxConnection.findFirst({
          where: { id, eventClaimId: listener.claimId, eventLeaseUntil: { gt: now }, ...mailboxEventEligibility },
        })
        // Ownership, credentials, endpoints and cadence changes restart the
        // socket rather than using credentials captured before the edit.
        if (!current || await authorizeMailboxRead(deps, current) !== 'allowed'
          || listenerIdentity(current) !== listenerIdentity(listener.row)) {
          listener.controller.abort()
          continue
        }
        const renewAt = new Date()
        const renewed = await deps.prisma.mailboxConnection.updateMany({
          where: { id, eventClaimId: listener.claimId, eventLeaseUntil: { gt: renewAt },
            ownershipRevision: current.ownershipRevision, ...mailboxEventEligibility },
          data: { eventLeaseUntil: new Date(renewAt.getTime() + LEASE_MS) },
        })
        if (renewed.count !== 1) { listener.controller.abort(); continue }
        clearTimeout(listener.leaseTimer)
        listener.leaseTimer = setTimeout(() => listener.controller.abort(), LEASE_MS)
        listener.leaseTimer.unref()
        const refreshed = await deps.prisma.mailboxConnection.findUnique({ where: { id } })
        if (refreshed) listener.row = refreshed
        if (current.lastMailReconciledAt
          && Date.now() - current.lastMailReconciledAt.getTime()
            < mailPollIntervalMs(current.pollIntervalMinutes)) continue
        try {
          const endpoints = await mailboxEndpointsFor(deps.prisma, current, deps.encryptionKeyRing)
          const status = await (deps.readStatus ?? readMailboxStatus)(endpoints, mailboxDialOptions(), {
            signal: listener.controller.signal, beforeRead: () => readAuthority(current, listener.claimId),
          })
          await reconcileMailboxFolderArrivals({ ...deps, authorize: (row) => authorizeMailboxRead(deps, row) }, {
            connection: current, claimId: listener.claimId, endpoints, signal: listener.controller.signal,
            beforeRead: () => readAuthority(current, listener.claimId),
          })
          await recordMailboxStatus(deps, current, listener.claimId, status, true)
          const checked = await deps.prisma.mailboxConnection.findUnique({ where: { id } })
          if (checked) listener.row = checked
        } catch (error) {
          if (error instanceof ImapError && error.kind === 'auth') {
            await markMailboxNeedsReauthorization(deps.prisma, id, current)
            listener.controller.abort()
          }
        }
      }
      const now = new Date()
      const rows = await deps.prisma.mailboxConnection.findMany({
        where: {
          AND: [mailboxEventEligibility,
            { OR: [{ eventLeaseUntil: null }, { eventLeaseUntil: { lt: now } }] },
            { OR: [{ eventRetryAt: null }, { eventRetryAt: { lte: now } }] }],
        },
        orderBy: { eventRetryAt: 'asc' }, take: 100,
      })
      for (const row of rows) {
        if (listeners.has(row.id) || stopped || deps.abortSignal.aborted) continue
        if (await authorizeMailboxRead(deps, row) !== 'allowed') continue
        const claimId = randomUUID()
        const claimAt = new Date()
        const claimed = await deps.prisma.mailboxConnection.updateMany({
          where: {
            id: row.id, ownershipRevision: row.ownershipRevision, ...mailboxEventEligibility,
            OR: [{ eventLeaseUntil: null }, { eventLeaseUntil: { lt: claimAt } }],
          },
          data: { eventClaimId: claimId, eventLeaseUntil: new Date(claimAt.getTime() + LEASE_MS) },
        })
        if (claimed.count === 1) {
          const claimedRow = await deps.prisma.mailboxConnection.findUnique({ where: { id: row.id } })
          if (claimedRow) launch(claimedRow, claimId)
        }
      }
    } finally { busy = false }
  }
  const timer = setInterval(() => void tick().catch(() => {
    // Fail closed on database loss: sockets must not outlive their leases.
    for (const listener of listeners.values()) listener.controller.abort()
  }), TICK_MS)
  timer.unref()
  const stop = () => {
    stopped = true
    clearInterval(timer)
    for (const listener of listeners.values()) listener.controller.abort()
  }
  deps.abortSignal.addEventListener('abort', stop, { once: true })
  void tick().catch(() => {
    for (const listener of listeners.values()) listener.controller.abort()
  })
  return { stop, tick }
}

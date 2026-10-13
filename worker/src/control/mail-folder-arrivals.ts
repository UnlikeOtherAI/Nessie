import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { ImapError, listMailboxFolders, readMailboxStatus, type MailboxEndpoints,
  type MailboxStatus } from '@nessie/agent-mail'
import { enqueueQueueJob } from '@nessie/db'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { COMMS_ENDPOINT_SYNC_TOPIC, parseOrganizationId, parseTeamId, parseUserId,
  resolveMailAutomationAction } from '@nessie/schemas'
import { mailboxDialOptions, type MailboxConnectionRow } from '@nessie/team-admin'
import { z } from 'zod'

import type { PrivateMailboxArrival } from './private-mailbox-arrivals.js'

const UidSchema = z.number().int().min(1).max(0xffffffff).nullable()
const StatusSchema = z.object({ messagesVisible: z.number().int().nonnegative(),
  uidNext: UidSchema, uidValidity: UidSchema }).strict()
const StoredStatusSchema = z.object({ ownershipRevision: z.number().int().nonnegative(),
  status: StatusSchema }).strict()
const FolderStatusesSchema = z.record(StoredStatusSchema)
type Folder = { id: string; name: string; excluded: boolean }

export type MailFolderArrivalDependencies = {
  prisma: PrismaClient
  realtimeTransport: Pick<PgRealtimeTransport, 'publishWs'>
  authorize: (connection: MailboxConnectionRow) => Promise<'allowed' | 'denied' | 'unavailable'>
  onArrival?: (tx: Prisma.TransactionClient, input: PrivateMailboxArrival) => Promise<void>
  listFolders?: typeof listMailboxFolders
  readStatus?: typeof readMailboxStatus
}

const capturedMailboxWhere = (connection: MailboxConnectionRow, claimId: string) => ({
  id: connection.id, organizationId: connection.organizationId, status: 'active' as const,
  ownerUserId: connection.ownerUserId, ownershipRevision: connection.ownershipRevision,
  teamId: connection.teamId, username: connection.username, imapHost: connection.imapHost,
  imapPort: connection.imapPort, imapSecurity: connection.imapSecurity,
  lastVerifiedAt: connection.lastVerifiedAt, pollIntervalMinutes: connection.pollIntervalMinutes,
  eventClaimId: claimId, eventLeaseUntil: { gt: new Date() },
})

/** A baseline and its exact-range delivery commit together under the same mailbox lease. */
export const recordMailboxFolderStatus = async (
  deps: MailFolderArrivalDependencies,
  input: { connection: MailboxConnectionRow; claimId: string; folder: Folder; status: MailboxStatus },
): Promise<void> => {
  if (input.folder.id.toUpperCase() === 'INBOX') return
  const status = StatusSchema.parse(input.status)
  const current = await deps.prisma.mailboxConnection.findFirst({
    where: capturedMailboxWhere(input.connection, input.claimId),
  })
  if (!current || await deps.authorize(current) !== 'allowed') return
  const parsed = FolderStatusesSchema.safeParse(current.mailFolderStatus)
  const stored = parsed.success ? parsed.data : {}
  const previous = stored[input.folder.id]
  const next = { ownershipRevision: current.ownershipRevision, status }
  if (JSON.stringify(previous) === JSON.stringify(next)) return
  const receiptId = randomUUID()
  const changed = await deps.prisma.$transaction(async (tx) => {
    const written = await tx.mailboxConnection.updateMany({
      where: { ...capturedMailboxWhere(current, input.claimId),
        mailFolderStatus: { equals: current.mailFolderStatus === null ? Prisma.JsonNull : current.mailFolderStatus } },
      data: { mailFolderStatus: { ...stored, [input.folder.id]: next } },
    })
    if (written.count !== 1) return false
    const prior = previous?.ownershipRevision === current.ownershipRevision ? previous.status : null
    // First discovery, transferred ownership, UIDVALIDITY reset and count-only
    // changes never replay history as newly received mail.
    if (!prior || status.uidValidity === null || prior.uidValidity !== status.uidValidity
      || prior.uidNext === null || status.uidNext === null || status.uidNext <= prior.uidNext) return false
    const arrival = { organizationId: current.organizationId, accountId: current.id,
      source: 'mailbox' as const, userId: current.ownerUserId ?? current.createdByUserId,
      teamId: current.teamId, receiptId, uidFrom: prior.uidNext, uidUntil: status.uidNext,
      uidValidity: status.uidValidity, folder: input.folder.id, automationExcluded: input.folder.excluded }
    if (!arrival.userId) return false
    if (current.ownerUserId) {
      await deps.onArrival?.(tx, { ...arrival, userId: arrival.userId })
    } else if (current.teamId && resolveMailAutomationAction(current.mailAutomationSettings,
      current.teamId, [input.folder.id], { automationExcluded: input.folder.excluded }) !== 'none') {
      const endpoint = await tx.commsEndpoint.findFirst({ where: {
        mailboxConnectionId: current.id, organizationId: current.organizationId, teamId: current.teamId,
        status: { in: ['active', 'read_only'] }, monitorUserId: { not: null },
      }, select: { id: true } })
      if (endpoint) await enqueueQueueJob(tx, {
        topic: COMMS_ENDPOINT_SYNC_TOPIC,
        payload: { endpointId: endpoint.id, folder: input.folder.id, uidFrom: prior.uidNext,
          uidUntil: status.uidNext, uidValidity: status.uidValidity },
        idempotencyKey: `mail-folder-arrival:${current.id}:${receiptId}`,
      })
    }
    return true
  })
  if (!changed) return
  const organizationId = parseOrganizationId(current.organizationId)
  const scopes = current.ownerUserId
    ? [{ kind: 'user' as const, organizationId, userId: parseUserId(current.ownerUserId) }]
    : current.teamId ? [{ kind: 'team' as const, organizationId, teamId: parseTeamId(current.teamId) }] : []
  if (scopes.length) await deps.realtimeTransport.publishWs(scopes, {
    event: 'mail.changed', data: { accountId: current.id, source: 'mailbox' },
  })
}

/** Non-INBOX folders reconcile on the account cadence while INBOX keeps its IDLE socket. */
export const reconcileMailboxFolderArrivals = async (
  deps: MailFolderArrivalDependencies,
  input: { connection: MailboxConnectionRow; claimId: string; endpoints: MailboxEndpoints;
    signal: AbortSignal; beforeRead: () => Promise<void> },
): Promise<void> => {
  if (input.signal.aborted) return
  await input.beforeRead()
  const options = mailboxDialOptions()
  const folders = await (deps.listFolders ?? listMailboxFolders)(input.endpoints, options)
  for (const folder of folders) {
    if (input.signal.aborted) return
    if (folder.id.toUpperCase() === 'INBOX') continue
    try {
      const status = await (deps.readStatus ?? readMailboxStatus)(input.endpoints, options, {
        signal: input.signal, beforeRead: input.beforeRead, folder: folder.id,
      })
      await recordMailboxFolderStatus(deps, { ...input, folder, status })
    } catch (error) {
      // A folder removed between LIST and SELECT is a routine metadata race.
      // Other failures retain reconciliation eligibility for the next tick.
      if (!(error instanceof ImapError) || error.kind !== 'not_found') throw error
    }
  }
}

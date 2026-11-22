import { enqueueQueueJob } from '@nessie/db'
import { loadConfig } from '@nessie/config'
import { approvedGoogleCapabilitiesFrom, COMMS_ENDPOINT_SYNC_TOPIC } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { captureCommsSourceAuthority } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { canShareMailboxInTeam, disableSharedMailActions, existingTeamMailChannel, MailboxShareError } from './mailbox-sharing.js'

type Db = PrismaClient | Prisma.TransactionClient

const readOwnerGoogle = async (db: Db, actor: AuthorizedActionContext, id: string) => {
  if (!actor.tenant.teamId || !await canShareMailboxInTeam(db, actor)) throw new MailboxShareError('SOURCE_UNAVAILABLE')
  const row = await db.commsConnection.findFirst({ where: {
    id, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, ownerUserId: actor.actor.actorId,
    provider: 'google', status: 'active', transferredAt: null, providerAccountId: { not: null }, credential: { isNot: null },
  }, select: { id: true, externalUserId: true, teamId: true, providerAccountId: true, authorizationRevision: true,
    grantedScopes: true, disabledCapabilities: true, mailAutomationSettings: true,
    sharedClientsEndpoint: { select: { id: true } } } })
  if (!row?.providerAccountId) throw new MailboxShareError('SOURCE_UNAVAILABLE')
  const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []
  const granted = strings(row.grantedScopes)
  const blocked = strings(row.disabledCapabilities)
  const approved = approvedGoogleCapabilitiesFrom(loadConfig().integrations.googleApprovedCapabilities)
  const required = ['gmail.read', 'gmail.send', 'gmail.compose'] as const
  const available = required.filter(capability => approved.has(capability) && !blocked.includes(capability))
  const has = (id: typeof required[number]) => available.includes(id) && capabilityIsGranted(id, granted)
  const canShare = has('gmail.read') && (has('gmail.send') || has('gmail.compose'))
  const sender = available.find(capability => capability === 'gmail.send' || capability === 'gmail.compose')
  const consent = available.includes('gmail.read') && sender ? ['gmail.read', sender] : []
  return { row, subject: row.providerAccountId, canShare, consent }
}

export const reviewGoogleMailboxShare = async (db: Db, actor: AuthorizedActionContext, id: string) => {
  const { row, canShare, consent } = await readOwnerGoogle(db, actor, id)
  const existing = await existingTeamMailChannel(db, row.teamId, row.externalUserId)
  return { address: row.externalUserId, teamId: row.teamId, revision: row.authorizationRevision,
    canShare, consent, endpointId: existing?.id ?? null }
}

export const shareGoogleMailbox = async (db: PrismaClient, actor: AuthorizedActionContext, id: string,
  reviewed: { teamId: string; address: string; revision: number }) => db.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${id}::uuid FOR UPDATE`
  const { row, subject, canShare } = await readOwnerGoogle(tx, actor, id)
  if (row.teamId !== reviewed.teamId || row.externalUserId !== reviewed.address
    || row.authorizationRevision !== reviewed.revision || !canShare) throw new MailboxShareError('SHARE_EXPIRED')
  if (row.sharedClientsEndpoint) return { endpointId: row.sharedClientsEndpoint.id }
  const scope = { organizationId: actor.tenant.organizationId, teamId: row.teamId, userId: actor.actor.actorId }
  const addressKey = row.teamId + ':' + row.externalUserId.toLowerCase()
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${addressKey}, 0))`
  const existing = await existingTeamMailChannel(tx, row.teamId, row.externalUserId)
  if (existing) return { endpointId: existing.id }
  if (await tx.commsEndpoint.count({ where: { organizationId: scope.organizationId, teamId: scope.teamId,
    provider: 'email', address: { equals: row.externalUserId, mode: 'insensitive' } } })
    || await tx.mailboxConnection.count({ where: { organizationId: scope.organizationId, teamId: scope.teamId,
      address: { equals: row.externalUserId, mode: 'insensitive' } } })) throw new MailboxShareError('ADDRESS_IN_USE')
  // Lock in the same order as handover. An already-started send must settle before changing audience.
  await tx.$queryRaw`SELECT id FROM gmail_draft_actions WHERE connection_id = ${id}::uuid
    AND state NOT IN ('sent', 'discarded') ORDER BY id FOR UPDATE`
  if (await tx.gmailDraftAction.count({ where: { connectionId: id, state: 'dispatching' } })) {
    throw new MailboxShareError('SEND_IN_PROGRESS')
  }
  await tx.gmailDraftAction.updateMany({ where: { connectionId: id, state: 'sending' }, data: {
    state: 'draft', sendAfter: null, claimedAt: null, heldHumanSendFingerprint: null, revision: { increment: 1 },
  } })
  await tx.sendAuthorizationGrant.updateMany({ where: { connectionId: id, revokedAt: null },
    data: { revokedAt: new Date() } })
  const origin = await captureCommsSourceAuthority(tx, scope, actor)
  const endpoint = await tx.commsEndpoint.create({ data: {
    organizationId: scope.organizationId, teamId: scope.teamId, audience: 'team', sharedAt: new Date(), provider: 'email', externalAccountId: 'gmail:' + id,
    gmailConnectionId: id, gmailProviderAccountId: subject, label: row.externalUserId, address: row.externalUserId,
    monitorUserId: scope.userId, monitorAuthorizationOrigin: origin, status: 'active',
    senderActivatedAt: new Date(), senderActivatedByUserId: scope.userId,
    grants: { create: { userId: scope.userId, grantedByUserId: scope.userId, role: 'manager' } },
  } })
  await enqueueQueueJob(tx, { topic: COMMS_ENDPOINT_SYNC_TOPIC, payload: { endpointId: endpoint.id, history: true },
    idempotencyKey: 'comms-initial-history:' + endpoint.id })
  await disableSharedMailActions(tx, scope, { id, kind: 'gmail' }, row.mailAutomationSettings)
  await tx.commsActivity.create({ data: { organizationId: scope.organizationId, endpointId: endpoint.id,
    actorUserId: scope.userId, kind: 'endpoint_enrolled', detail: { source: 'gmail' } } })
  return { endpointId: endpoint.id }
})

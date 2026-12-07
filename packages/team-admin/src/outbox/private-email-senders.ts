import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { originalHumanAuthorId } from '@nessie/runtime'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { OutboxError, type OutboxDb, type OutboxScope } from './errors.js'

type Source = 'gmail' | 'mailbox'
export type PrivateSenderAccess = { kind: 'owner' } | { kind: 'agent'; agentId: string }
  | { kind: 'draft-owner' }
  | { kind: 'selected'; accounts: readonly { source: Source | 'microsoft'; accountId: string }[] }

export const PRIVATE_OUTBOX_PREFIX = 'outbox-private:'
const unavailable = () => new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'This private sender is unavailable')

// The same selection on two teams creates two separate private conversation histories.
// Include the owner and source revision so a transfer cannot revive an old scheduled send.
const binding = (scope: OutboxScope, source: Source, accountId: string, revision: number) => {
  const key = [scope.organizationId, scope.teamId, scope.userId, source, accountId, revision].join(':')
  const bytes = createHash('sha256').update(PRIVATE_OUTBOX_PREFIX + key).digest()
  bytes[6] = (bytes[6]! & 15) | 128
  bytes[8] = (bytes[8]! & 63) | 128
  const hex = bytes.toString('hex')
  return { id: [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-'),
    externalAccountId: PRIVATE_OUTBOX_PREFIX + key, source, accountId }
}

export const privateOutboxEmailSenders = async (db: OutboxDb, scope: OutboxScope) => {
  const access = scope.privateSenders
  if (!access || (access.kind === 'selected' && !access.accounts.length)) return []
  const allowed = (source: Source) => access.kind === 'selected'
    ? { id: { in: access.accounts.filter(a => a.source === source).map(a => a.accountId) } } : {}
  const owner = { organizationId: scope.organizationId, ownerUserId: scope.userId, status: 'active' as const }
  const [mailboxes, gmail] = await Promise.all([
    db.mailboxConnection.findMany({ where: { ...owner, teamId: null, ...allowed('mailbox'),
      ...(access.kind === 'agent' ?
        { agentAccess: { some: { agentId: access.agentId, grantedByUserId: scope.userId } } } : {}) },
      select: { id: true, label: true, address: true, ownershipRevision: true } }),
    db.commsConnection.findMany({ where: { ...owner, ...allowed('gmail'), teamId: scope.teamId, provider: 'google',
      transferredAt: null, providerAccountId: { not: null }, sharedClientsEndpoint: null,
      ...(access.kind === 'agent' ?
        { mailboxAgentAccess: { some: { agentId: access.agentId, ownerUserId: scope.userId } } } : {}) },
      select: { id: true, externalUserId: true, authorizationRevision: true, grantedScopes: true,
        disabledCapabilities: true } }),
  ])
  return [...mailboxes.map(m => ({ ...binding(scope, 'mailbox', m.id, m.ownershipRevision),
    address: m.address, label: m.label })),
    ...gmail.filter(g => (['gmail.compose', 'gmail.send'] as const).some(cap => Array.isArray(g.grantedScopes)
      && capabilityIsGranted(cap, g.grantedScopes.filter((s): s is string => typeof s === 'string'))
      && !(Array.isArray(g.disabledCapabilities) && g.disabledCapabilities.includes(cap))))
      .map(g => ({ ...binding(scope, 'gmail', g.id, g.authorizationRevision),
        address: g.externalUserId, label: g.externalUserId }))]
}

export const isPrivateOutboxBinding = (externalAccountId: string) => externalAccountId.startsWith(PRIVATE_OUTBOX_PREFIX)

export type DraftFromSelection = { address: string; ownerUserId: string; requesterMessageId?: string }

/** A live owner can name their From address. Other runs need an existing grant from that owner. */
export const resolveAgentDraftFrom = async (db: OutboxDb,
  input: { organizationId: string; teamId: string; agentId: string; runId: string | null; threadId: string | null;
    requestedByUserId: string | null }, selection: DraftFromSelection) => {
  const address = selection.address.toLowerCase()
  const run = selection.requesterMessageId && input.threadId && input.runId
    && input.requestedByUserId === selection.ownerUserId ? await db.run.findFirst({
      where: { id: input.runId, threadId: input.threadId, agentId: input.agentId, status: 'running',
        launchParentRunId: null, triggerMessageId: selection.requesterMessageId },
      select: { triggerMessage: { select: { role: true, userId: true, agentId: true, onBehalfOfUserId: true,
        metadata: true, content: true, deletedAt: true, threadId: true } } },
    }) : null
  const message = run?.triggerMessage
  const addresses = message?.content.match(/[\w.!#$%&'*+/=?^_`{|}~-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
  const namedByOwner = message?.threadId === input.threadId && message?.deletedAt === null
    && originalHumanAuthorId(message) === selection.ownerUserId
    && addresses.some(value => value.toLowerCase() === address)
  const privateSenders: PrivateSenderAccess = namedByOwner
    ? { kind: 'draft-owner' } : { kind: 'agent', agentId: input.agentId }
  const scope = { organizationId: input.organizationId, teamId: input.teamId,
    userId: selection.ownerUserId, privateSenders }
  const senders = await privateOutboxEmailSenders(db, scope)
  const matching = senders.filter(sender => sender.address.toLowerCase() === address)
  if (matching.length !== 1) throw unavailable()
  return { scope, id: matching[0]!.id }
}

type DraftChannel = { endpointId: string; emailSenderEndpointId: string | null }

/** A private From address is a delivery choice. The draft stays on its original Clients channel. */
export const outboxRevisionChannel = async (db: OutboxDb, scope: { organizationId: string; teamId: string },
  rows: readonly DraftChannel[]) => {
  const ids = [...new Set(rows.flatMap(row => row.emailSenderEndpointId ? [row.emailSenderEndpointId] : []))]
  const privateIds = new Set(ids.length ? (await db.commsEndpoint.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId, id: { in: ids },
      provider: 'email', audience: 'personal', externalAccountId: { startsWith: PRIVATE_OUTBOX_PREFIX } },
    select: { id: true },
  })).map(endpoint => endpoint.id) : [])
  return (row: DraftChannel) => row.emailSenderEndpointId && !privateIds.has(row.emailSenderEndpointId)
    ? row.emailSenderEndpointId : row.endpointId
}

// Create routing state only when the person chooses this sender. Never enroll the private
// credential in team sync or copy any of its incoming mail into Clients.
export const usePrivateOutboxSender = async (tx: Prisma.TransactionClient, scope: OutboxScope, id: string) => {
  const selected = (await privateOutboxEmailSenders(tx, scope)).find(s => s.id === id)
  if (!selected) throw unavailable()
  const { organizationId, teamId, userId } = scope
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`
  const endpoint = await tx.commsEndpoint.upsert({ where: { id }, update: {}, create: {
    id, organizationId, teamId, provider: 'email', audience: 'personal', personalOwnerUserId: userId,
    grantRequired: true, externalAccountId: selected.externalAccountId,
      address: selected.address, label: selected.label,
    status: 'active', grants: { create: { userId, grantedByUserId: userId, role: 'manager' } },
  } })
  if (endpoint.externalAccountId !== selected.externalAccountId || endpoint.audience !== 'personal'
    || endpoint.personalOwnerUserId !== userId || endpoint.status !== 'active') throw unavailable()
  return endpoint
}

export const holdsPrivateOutboxClaim = async (tx: Prisma.TransactionClient, id: string | undefined,
  endpointId: string, sendKey: string, userId: string) => Boolean(id && await tx.outboxItem.count({ where: {
    id, status: 'sending', sendKey, sendingByUserId: userId, emailSenderEndpointId: endpointId,
  } }))

type Endpoint = { id: string; externalAccountId: string; organizationId: string; teamId: string; address: string;
  personalOwnerUserId: string | null; audience: string | null; status: string }

// A routing row survives revoked or transferred credentials for history. Derive its
// transport from the current owner and exact revision again before provider dispatch.
export const privateOutboxSource = async (db: OutboxDb, endpoint: Endpoint, userId: string) => {
  if (!isPrivateOutboxBinding(endpoint.externalAccountId)) return null
  if (endpoint.status !== 'active' || endpoint.audience !== 'personal' || endpoint.personalOwnerUserId !== userId)
    throw unavailable()
  const selected = (await privateOutboxEmailSenders(db, { ...endpoint, userId, privateSenders: { kind: 'owner' } }))
    .find(s => s.id === endpoint.id && s.externalAccountId === endpoint.externalAccountId
      && s.address === endpoint.address)
  if (!selected) throw unavailable()
  return selected
}

import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { OutboxError, type OutboxDb, type OutboxScope } from './errors.js'

type Source = 'gmail' | 'mailbox'
export type PrivateSenderAccess = { kind: 'owner' } | { kind: 'agent'; agentId: string }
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

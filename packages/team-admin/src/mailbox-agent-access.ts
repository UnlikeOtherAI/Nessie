import type { Prisma, PrismaClient } from '@prisma/client'

import { GOOGLE_CAPABILITIES, capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { OPERATION_RECEIPT_SCOPE, buildVisibleAgentWhere, selectedTeamIdOf } from '@nessie/db'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { MailboxConnectionError } from './mailbox-connections.js'

export const allowedGmailConnectionIdsForAgent = async (
  db: PrismaClient | Prisma.TransactionClient,
  input: { agentId: string; ownerUserId: string },
): Promise<string[]> => {
  const rows = await db.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS,
      operationKey: input.agentId,
      inputHash: input.ownerUserId,
    },
    select: { scopeId: true },
  })
  return rows.map((row) => row.scopeId)
}

export const hasGmailMailboxAgentAccess = async (
  db: PrismaClient | Prisma.TransactionClient,
  input: { connectionId: string; agentId: string; ownerUserId?: string },
): Promise<boolean> => {
  const row = await db.operationReceipt.findFirst({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS,
      scopeId: input.connectionId,
      operationKey: input.agentId,
      ...(input.ownerUserId ? { inputHash: input.ownerUserId } : {}),
    },
    select: { scopeId: true },
  })
  return row !== null
}

/** A Google connection with an authorized Gmail capability can offer per-mailbox agent grants. */
export const hasGmailMailboxScopes = (value: unknown): boolean => {
  if (!Array.isArray(value)) return false
  const scopes = value.filter((scope): scope is string => typeof scope === 'string')
  return GOOGLE_CAPABILITIES.some(capability => capability.id.startsWith('gmail.')
    && capabilityIsGranted(capability.id, scopes))
}

/**
 * Whether this Google sign-in's inbox can be read now: the permission was
 * granted and has not been switched off here. A sign-in that can only send, or
 * whose mail its owner disabled, is not a mailbox an assistant can work in.
 */
export const gmailInboxUsable = (row: { grantedScopes: unknown; disabledCapabilities: unknown }): boolean => {
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
  return capabilityIsGranted('gmail.read', strings(row.grantedScopes))
    && !strings(row.disabledCapabilities).includes('gmail.read')
}

/** The agents whose newest recorded access change on this account is a switch-off. */
const switchedOffAssistants = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; connectionId: string; source: 'mailbox' | 'gmail' },
): Promise<Set<string>> => {
  const changes = await tx.auditLog.findMany({
    orderBy: { createdAt: 'desc' },
    select: { action: true, metadata: true },
    where: {
      action: { in: ['mailbox.access.granted', 'mailbox.access.revoked'] },
      organizationId: input.organizationId, outcome: 'success', resourceId: input.connectionId,
      resourceType: input.source === 'gmail' ? 'comms_connection' : 'mailbox_connection',
    },
  })
  const newest = new Map<string, string>()
  for (const change of changes) {
    const agentId = (change.metadata as { agentId?: unknown } | null)?.agentId
    if (typeof agentId === 'string' && !newest.has(agentId)) newest.set(agentId, change.action)
  }
  return new Set([...newest].filter(([, action]) => action === 'mailbox.access.revoked').map(([agentId]) => agentId))
}

/**
 * An organisation's assistant created after its people connected their mail
 * starts where one created before would be: allowed on each private mailbox by
 * that mailbox's owner. Without this the default depended on which came first,
 * the assistant or the mailbox. A new agent has no recorded choice to respect.
 */
export const grantNewAssistantPrivateMailboxAccess = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; agentId: string },
): Promise<void> => {
  const agent = await tx.agent.findFirst({
    select: { ownerUserId: true },
    where: { id: input.agentId, organizationId: input.organizationId, agentKind: 'personal_assistant',
      delegationMode: 'act_as_requesting_user', deletedAt: null, systemManaged: true },
  })
  if (!agent) return
  // An organisation's assistant serves every member; one that belongs to a person serves that person.
  const mailboxes = await tx.mailboxConnection.findMany({
    select: { id: true, ownerUserId: true },
    where: { organizationId: input.organizationId, teamId: null,
      ownerUserId: agent.ownerUserId ?? { not: null } },
  })
  await tx.mailboxConnectionAgentAccess.createMany({
    data: mailboxes.flatMap((mailbox) => mailbox.ownerUserId ? [{
      agentId: input.agentId, connectionId: mailbox.id, grantedByUserId: mailbox.ownerUserId,
      organizationId: input.organizationId,
    }] : []),
    skipDuplicates: true,
  })
  const google = await tx.commsConnection.findMany({
    select: { grantedScopes: true, id: true, ownerUserId: true },
    where: { organizationId: input.organizationId, provider: 'google', status: { not: 'disconnected' },
      transferredAt: null, ...(agent.ownerUserId ? { ownerUserId: agent.ownerUserId } : {}) },
  })
  await tx.operationReceipt.createMany({
    data: google.filter((connection) => hasGmailMailboxScopes(connection.grantedScopes)).map((connection) => ({
      scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS,
      scopeId: connection.id,
      operationKey: input.agentId,
      inputHash: connection.ownerUserId,
      payload: {},
    })),
    skipDuplicates: true,
  })
}

/** The org assistant delegates only the private mailbox owner's identity. */
export const mailboxPersonalAssistantWhere = (ownerUserId: string): Prisma.AgentWhereInput => ({
  agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user',
  deletedAt: null, OR: [{ ownerUserId: null }, { ownerUserId }],
})

/**
 * A private mailbox starts with its owner's own assistant allowed.
 *
 * The assistant acts only as that person, so a mailbox they connect privately is
 * one account wherever they connected it: Clients, their settings, Email
 * addresses or the assistant's own card. Asking them to allow their own
 * assistant afterwards read as a second, different connection, and sent them
 * back to a connect form that could only answer "already connected".
 *
 * It writes the ordinary per-mailbox row, issued by the owner, so the selector,
 * the account page and Check access read one decision and the owner can still
 * switch it off. Call it only where the owner themself connects or receives the
 * mailbox, inside that write's transaction.
 *
 * `respectEarlierChoice` is for an account that keeps its identity across the
 * event, as a Google sign-in does when it is disconnected and connected again
 * or loses and regains its mail permission: an owner who switched their
 * assistant off there stays switched off. "Off" is the absence of a row, so
 * the choice is read from where it was recorded, the audit trail.
 */
export const grantOwnerAssistantMailboxAccess = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; connectionId: string; ownerUserId: string; source: 'mailbox' | 'gmail';
    respectEarlierChoice?: boolean },
): Promise<string[]> => {
  const eligible = await tx.agent.findMany({
    select: { id: true },
    where: { organizationId: input.organizationId, ...mailboxPersonalAssistantWhere(input.ownerUserId) },
  })
  const declined = input.respectEarlierChoice ? await switchedOffAssistants(tx, input) : new Set<string>()
  const assistants = eligible.filter((agent) => !declined.has(agent.id))
  if (assistants.length === 0) return []
  if (input.source === 'gmail') {
    await tx.operationReceipt.createMany({
      data: assistants.map((agent) => ({
        scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS,
        scopeId: input.connectionId,
        operationKey: agent.id,
        inputHash: input.ownerUserId,
        payload: {},
      })),
      skipDuplicates: true,
    })
  } else {
    await tx.mailboxConnectionAgentAccess.createMany({
      data: assistants.map((agent) => ({
        agentId: agent.id, connectionId: input.connectionId,
        grantedByUserId: input.ownerUserId, organizationId: input.organizationId,
      })),
      skipDuplicates: true,
    })
  }
  return assistants.map((agent) => agent.id)
}

/** The account owner explicitly chooses which agents may use this mailbox. */
export const setMailboxAgentAccess = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    connectionId: string
    source?: 'mailbox' | 'gmail'
    agentId: string
    grantedByUserId: string
    teamId: string
    actorContext?: AuthorizedActionContext
    allowed: boolean
  },
): Promise<void> => prisma.$transaction(async (tx) => {
  const gmail = input.source === 'gmail'
  const select = { ownerUserId: true, teamId: true }
  const where = { id: input.connectionId, organizationId: input.organizationId }
  // Serialize with ownership changes and disconnects on the source row.
  if (gmail) {
    await tx.$queryRaw`SELECT id FROM comms_connections
      WHERE id = ${input.connectionId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`
  } else {
    await tx.$queryRaw`SELECT id FROM mailbox_connections
      WHERE id = ${input.connectionId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`
  }
  const connection = gmail
    ? await tx.commsConnection.findFirst({ where: {
      ...where, provider: 'google', ownerUserId: input.grantedByUserId,
      teamId: input.teamId, status: { not: 'disconnected' },
    }, select: { ...select, grantedScopes: true } })
    : await tx.mailboxConnection.findFirst({ where, select })
  if (!connection) throw new MailboxConnectionError('connection_not_found', 'That mailbox was not found.')
  if (gmail && input.allowed && (!('grantedScopes' in connection) || !hasGmailMailboxScopes(connection.grantedScopes))) {
    throw new MailboxConnectionError('not_permitted', 'Connect Gmail before granting mailbox access.')
  }
  if (connection.ownerUserId && connection.ownerUserId !== input.grantedByUserId) {
    throw new MailboxConnectionError('not_permitted', 'Only this mailbox’s owner can change its agent access.')
  }
  if (connection.teamId && connection.teamId !== input.teamId) {
    throw new MailboxConnectionError('connection_not_found', 'That mailbox was not found.')
  }
  const organization = await tx.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  const uoaMembershipVerified = Boolean(organization?.externalOrgId)
  if (uoaMembershipVerified) {
    const actor = input.actorContext
    if (!actor || actor.actor.actorType !== 'user' || actor.actor.actorId !== input.grantedByUserId
      || actor.tenant.organizationId !== input.organizationId || selectedTeamIdOf(actor.tenant) !== input.teamId) {
      throw new MailboxConnectionError('not_permitted', 'Your current team access is required.')
    }
    const decision = await consumeActorHumanAuthority(tx, actor)
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(input.teamId)
      || (!connection.ownerUserId && connection.teamId && !['owner', 'admin'].includes(decision.entitlements.organizationRole))) {
      throw new MailboxConnectionError('not_permitted', 'Your current team access is required.')
    }
  }
  if (!input.allowed) {
    if (gmail) {
      await tx.operationReceipt.deleteMany({
        where: {
          scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS,
          scopeId: input.connectionId,
          operationKey: input.agentId,
          inputHash: input.grantedByUserId,
        },
      })
      return
    }
    await tx.mailboxConnectionAgentAccess.deleteMany({
      where: { agentId: input.agentId, connectionId: input.connectionId, organizationId: input.organizationId },
    })
    return
  }
  const agent = await tx.agent.findFirst({
    select: { id: true },
    where: {
      id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      OR: [buildVisibleAgentWhere({
        organizationId: input.organizationId, teamId: input.teamId,
        userId: input.grantedByUserId, uoaMembershipVerified,
      }), ...(connection.ownerUserId
        ? [mailboxPersonalAssistantWhere(connection.ownerUserId)] : [])],
    },
  })
  if (!agent) throw new MailboxConnectionError('agent_not_found', 'That agent cannot use this mailbox.')
  if (gmail) {
    const key = {
      scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS,
      scopeId: input.connectionId,
      operationKey: input.agentId,
    }
    await tx.operationReceipt.upsert({
      where: { scopeKind_scopeId_operationKey: key },
      create: { ...key, inputHash: input.grantedByUserId, payload: {} },
      update: {},
    })
    return
  }
  await tx.mailboxConnectionAgentAccess.upsert({
    create: {
      agentId: input.agentId, connectionId: input.connectionId,
      grantedByUserId: input.grantedByUserId, organizationId: input.organizationId,
    },
    update: connection.ownerUserId ? { grantedByUserId: input.grantedByUserId } : {},
    where: { connectionId_agentId: { agentId: input.agentId, connectionId: input.connectionId } },
  })
})

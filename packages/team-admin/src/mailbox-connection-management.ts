import type { AuthorizedActionContext } from '@nessie/schemas'
import { captureCommsSourceAuthority } from './comms-source-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { testMailboxConnection } from '@nessie/agent-mail'
import type { MailboxConnectionRecord } from '@nessie/schemas'

import {
  MailboxConnectionError,
  mailboxConnectionFailureMessage,
  mailboxConnectionTestFailure,
  presentMailboxConnection,
  type ActingMember,
  type MailboxConnectionTestFailure,
} from './mailbox-connections.js'
import { mailboxDialOptions, mailboxEndpointsFor, type MailboxConnectionRow } from './mailbox-connection-endpoints.js'

const MANAGER_ROLES = new Set(['owner', 'admin'])

/** The assistant offers only accounts whose lifecycle this person may manage. */
export const listManageableMailboxConnectionsForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; actor: ActingMember },
): Promise<MailboxConnectionRecord[]> => {
  const sharedWhere: Prisma.MailboxConnectionWhereInput = MANAGER_ROLES.has(input.actor.role)
    ? { teamId: input.actor.teamId, clientsOnly: false }
    : { id: { in: [] } }
  const rows = await prisma.mailboxConnection.findMany({
    include: { agentAccess: { select: { agentId: true } } },
    orderBy: { createdAt: 'asc' },
    where: { organizationId: input.organizationId, OR: [{ ownerUserId: input.actor.userId }, sharedWhere] },
  })
  return rows.map(presentMailboxConnection)
}

/** Personal ownership or selected-team shared administration admits management. */
export const loadManageableMailboxConnection = async (
  prisma: PrismaClient,
  input: { organizationId: string; actor: ActingMember; connectionId: string },
): Promise<MailboxConnectionRow> => {
  const connection = await prisma.mailboxConnection.findFirst({
    where: { id: input.connectionId, organizationId: input.organizationId },
  })
  if (!connection) throw new MailboxConnectionError('connection_not_found', 'That mailbox connection is gone.')
  if (connection.clientsOnly) {
    // Said with the way out: an assistant that read only "manage it in Clients" told its person there was none.
    throw new MailboxConnectionError('connection_not_found', 'Manage this address from its Clients channel. '
      + 'The member who connected it can also take it as their private mailbox with Connect email, '
      + 'which asks for no password.')
  }
  const isOwnPersonal = connection.ownerUserId === input.actor.userId
  if (!isOwnPersonal && connection.teamId !== null && connection.teamId !== input.actor.teamId) {
    throw new MailboxConnectionError('connection_not_found', 'That mailbox connection is gone.')
  }
  const isSharedManager = connection.teamId !== null && MANAGER_ROLES.has(input.actor.role)
  if (!isOwnPersonal && !isSharedManager) {
    throw new MailboxConnectionError(
      'not_permitted',
      'Only the person who connected this mailbox, or an owner or admin for a shared one, can change it.',
    )
  }
  return connection
}

type MailboxManagementSnapshot = Pick<MailboxConnectionRow,
  'id' | 'organizationId' | 'ownerUserId' | 'teamId' | 'ownershipRevision'>

const capturedManagementWhere = (connection: MailboxManagementSnapshot) => ({
  id: connection.id, organizationId: connection.organizationId, ownerUserId: connection.ownerUserId,
  teamId: connection.teamId, ownershipRevision: connection.ownershipRevision,
})

const ownershipChanged = () => new MailboxConnectionError(
  'connection_not_found', 'That mailbox connection is no longer available to you.',
)

const requireCurrentManagement = async (prisma: PrismaClient, connection: MailboxManagementSnapshot): Promise<void> => {
  const current = await prisma.mailboxConnection.findFirst({
    where: capturedManagementWhere(connection), select: { id: true },
  })
  if (!current) throw ownershipChanged()
}

/** Retesting may recover inactive credentials, but never a previous owner's capture. */
export const verifyMailboxConnection = async (
  prisma: PrismaClient,
  connection: MailboxConnectionRow,
  options: {
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    sourceActor?: AuthorizedActionContext
    testConnection?: typeof testMailboxConnection
  },
): Promise<{ ok: boolean; detail: string; failureCode?: Uppercase<MailboxConnectionTestFailure> }> => {
  const actor = options.sourceActor
  if (actor) {
    const userId = actor.actionContext.effectiveUserId ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
    const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
    if (!userId || !teamId) throw ownershipChanged()
    await captureCommsSourceAuthority(prisma, { organizationId: connection.organizationId, teamId, userId }, actor)
  }
  await requireCurrentManagement(prisma, connection)
  const endpoints = await mailboxEndpointsFor(prisma, connection, options.encryptionSecret)
  await requireCurrentManagement(prisma, connection)
  let verdict: { ok: boolean; detail: string; failureCode?: Uppercase<MailboxConnectionTestFailure> }
  try {
    const result = await (options.testConnection ?? testMailboxConnection)(endpoints, mailboxDialOptions())
    verdict = { ok: true,
      detail: `${result.folder} is reachable (${result.messagesVisible} messages) and sending works.` }
  } catch (error) {
    const failure = mailboxConnectionTestFailure(error)
    verdict = { ok: false, detail: mailboxConnectionFailureMessage(failure),
      failureCode: failure.toUpperCase() as Uppercase<MailboxConnectionTestFailure> }
  }
  // A conditional write takes the row lock and compares the revision atomically.
  // Old admitted provider work may finish, but cannot change status or return its result.
  if (verdict.ok || verdict.failureCode === 'CREDENTIAL_REJECTED') {
    const changed = await prisma.$transaction(async tx => {
      const actor = options.sourceActor
      const userId = actor?.actionContext.effectiveUserId
        ?? (actor?.actor.actorType === 'user' ? actor.actor.actorId : connection.ownerUserId ?? connection.createdByUserId)
      const teamId = actor?.tenant.teamId ?? actor?.actionContext.teamId ?? connection.teamId
      if (verdict.ok && !userId) throw ownershipChanged()
      const authorizationOrigin = verdict.ok && teamId && userId ? await captureCommsSourceAuthority(tx, {
        organizationId: connection.organizationId, teamId, userId,
      }, actor) : undefined
      return tx.mailboxConnection.updateMany({ where: capturedManagementWhere(connection),
        data: verdict.ok ? { lastVerifiedAt: new Date(), status: 'active', statusReason: null,
          ...(authorizationOrigin === undefined ? {} : { authorizationOrigin,
            ...(actor ? { ownershipRevision: { increment: 1 } } : {}) }) }
          : { status: 'needs_reauthorization', statusReason: verdict.detail } })
    })
    if (changed.count !== 1) throw ownershipChanged()
  } else await requireCurrentManagement(prisma, connection)
  return verdict
}

/** Only the provider saying "no" is a credential problem. */
export const isCredentialRejection = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'kind' in error && (error as { kind?: string }).kind === 'auth'

/** Disconnect the admitted scope atomically; grants and sealed credentials cascade. */
export const deleteMailboxConnection = async (
  prisma: PrismaClient,
  connection: MailboxManagementSnapshot,
): Promise<void> => {
  const deleted = await prisma.mailboxConnection.deleteMany({ where: capturedManagementWhere(connection) })
  if (deleted.count !== 1) throw ownershipChanged()
}

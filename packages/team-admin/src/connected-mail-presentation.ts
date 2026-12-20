import type { Prisma, PrismaClient } from '@prisma/client'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { isFullUoaRole, type AuthorizedActionContext, type ConnectedMailSource,
  type MailSurfaceDoorwayMode } from '@nessie/schemas'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'

import {
  MailboxAccessError,
  listReachableMailboxes,
  type ReachableMailbox,
} from './mailbox-connection-access.js'

/**
 * Authorization for an agent-created doorway into the connected-mail surface.
 *
 * A doorway contains no provider content, but it grants a client a reason to
 * open a private surface. It therefore repeats the live viewer entitlement
 * checks instead of treating a run's older actor context as authority. The API
 * mail routes should use this same seam when they land.
 */
export class ConnectedMailPresentationError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message)
    this.name = 'ConnectedMailPresentationError'
  }
}

export type ConnectedMailPresentationAccess = {
  accountId: string
  basis: { scopeId: string; scopeType: 'user' | 'team' }
  source: ConnectedMailSource
}

type MailDb = PrismaClient | Prisma.TransactionClient

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

const gmailCapabilityForMode = (mode: MailSurfaceDoorwayMode): 'gmail.read' | 'gmail.compose' =>
  mode === 'compose' ? 'gmail.compose' : 'gmail.read'

const resolvePresentationMailbox = async (
  prisma: MailDb,
  input: {
    accountId?: string
    agentId: string
    effectiveUserId: string
    organizationId: string
    teamId: string
  },
): Promise<ReachableMailbox> => {
  const visible = await listReachableMailboxes(prisma, input)
  if (visible.length === 0) {
    throw new ConnectedMailPresentationError('That mail account is not available to you.')
  }
  if (input.accountId) {
    const named = visible.find((candidate) => candidate.connection.id === input.accountId)
    if (!named) throw new ConnectedMailPresentationError('That mail account is not available to you.')
    return named
  }
  if (visible.length > 1) {
    const options = visible.map((candidate) =>
      `${candidate.connection.label} (${candidate.connection.id})`).join('; ')
    throw new MailboxAccessError(
      'AMBIGUOUS_MAILBOX',
      `I can reach more than one mailbox, so tell me which to use by passing connectionId: ${options}.`,
    )
  }
  const only = visible[0]
  if (!only) throw new ConnectedMailPresentationError('That mail account is not available to you.')
  return only
}

const resolveGmailPresentationAccess = async (
  prisma: MailDb,
  input: {
    accountId: string
    agentId: string
    draftId?: string
    effectiveUserId: string
    mode: MailSurfaceDoorwayMode
    organizationId: string
    teamId: string
  },
): Promise<ConnectedMailPresentationAccess> => {
  const connection = await prisma.commsConnection.findFirst({
    select: { disabledCapabilities: true, grantedScopes: true, id: true, ownerUserId: true },
    where: {
      id: input.accountId,
      organizationId: input.organizationId,
      ownerUserId: input.effectiveUserId,
      mailboxAgentAccess: { some: { agentId: input.agentId, ownerUserId: input.effectiveUserId } },
      provider: 'google',
      status: 'active',
      teamId: input.teamId,
    },
  })
  if (!connection) {
    throw new ConnectedMailPresentationError('That mail account is not available to you.')
  }
  const capability = gmailCapabilityForMode(input.mode)
  if (
    !capabilityIsGranted(capability, strings(connection.grantedScopes))
    || strings(connection.disabledCapabilities).includes(capability)
  ) {
    throw new ConnectedMailPresentationError('That mail account is not available to you.')
  }
  if (input.draftId) {
    const draft = await prisma.gmailDraftAction.findFirst({
      where: {
        connectionId: connection.id,
        id: input.draftId,
        organizationId: input.organizationId,
        ownerUserId: input.effectiveUserId,
      },
    })
    if (!draft) throw new ConnectedMailPresentationError('That mail account is not available to you.')
  }
  return {
    accountId: connection.id,
    basis: { scopeId: connection.ownerUserId, scopeType: 'user' },
    source: 'gmail',
  }
}

const resolveMicrosoftPresentationAccess = async (
  prisma: MailDb,
  input: {
    accountId: string
    agentId: string
    draftId?: string
    effectiveUserId: string
    mode: MailSurfaceDoorwayMode
    organizationId: string
    teamId: string
  },
): Promise<ConnectedMailPresentationAccess> => {
  const unavailable = () => new ConnectedMailPresentationError('That mail account is not available to you.')
  const connection = await prisma.commsConnection.findFirst({
    select: { disabledCapabilities: true, grantedScopes: true, id: true, ownerUserId: true },
    where: {
      id: input.accountId,
      organizationId: input.organizationId,
      ownerUserId: input.effectiveUserId,
      mailboxAgentAccess: { some: { agentId: input.agentId, ownerUserId: input.effectiveUserId } },
      provider: 'microsoft',
      status: 'active',
      teamId: input.teamId,
    },
  })
  const capability = input.mode === 'compose' ? 'mail.write' : 'mail.read'
  if (!connection
    || !microsoftCapabilityIsGranted(capability, strings(connection.grantedScopes))
    || strings(connection.disabledCapabilities).includes(capability)) throw unavailable()
  if (input.draftId && !await prisma.microsoftDraftAction.findFirst({
    where: {
      connectionId: connection.id,
      id: input.draftId,
      organizationId: input.organizationId,
      ownerUserId: input.effectiveUserId,
    },
  })) throw unavailable()
  return {
    accountId: connection.id,
    basis: { scopeId: connection.ownerUserId, scopeType: 'user' },
    source: 'microsoft',
  }
}

/**
 * Resolve a doorway's account and prove the current requester can open it.
 *
 * This intentionally does not decrypt a credential or contact a provider: it
 * is presentation only. Provider reads and sends keep their own capability and
 * approval gates.
 */
export const resolveConnectedMailPresentationAccess = async (
  prisma: PrismaClient,
  input: {
    accountId?: string
    agentId: string
    draftId?: string
    effectiveUserId: string | null
    mode: MailSurfaceDoorwayMode
    organizationId: string
    source: ConnectedMailSource
    /** The run's team: a Google account connected in another team is not offered. */
    teamId: string
  },
  authority?: { actor: AuthorizedActionContext; admission?: HumanAuthorityAdmission | undefined },
) => {
  const userId = input.effectiveUserId
  if (!userId) throw new ConnectedMailPresentationError('I can only open mail for the person who is asking right now.')
  const scope = { organizationId: input.organizationId, teamId: input.teamId, userId }
  const origin = authority?.actor
  const prepared = await prepareSavedActorAuthority(prisma, { ...scope, origin }, authority?.admission,
    origin, { fresh: true })
  const checkMembership = async (db: MailDb) => {
    const decision = await prepared.consume(db, origin)
    if (decision.status === 'unavailable' || decision.status === 'expired') {
      throw new ConnectedMailPresentationError('Your current team access could not be checked. Try again.', true)
    }
    if (decision.status !== 'allowed'
      || (decision.entitlements.kind === 'uoa' && !decision.entitlements.teamIds.includes(scope.teamId))) {
      throw new ConnectedMailPresentationError('That mail account is not available to you.')
    }
    return decision.entitlements.kind === 'local'
      || isFullUoaRole(decision.entitlements.teamRoles[origin?.actionContext.uoaIdentity?.teamId ?? ''])
  }
  const readAccess = async (db: MailDb, accountId?: string): Promise<ConnectedMailPresentationAccess> => {
    const fullTeamMember = await checkMembership(db)
    if (input.source === 'mailbox') {
      const mailbox = await resolvePresentationMailbox(db, { ...input, accountId, effectiveUserId: userId })
      if (mailbox.scope === 'team' && !fullTeamMember) {
        throw new ConnectedMailPresentationError('That mail account is not available to you.')
      }
      return { accountId: mailbox.connection.id, basis: mailbox.basis, source: 'mailbox' }
    }
    if (input.source === 'microsoft') {
      if (!accountId) throw new ConnectedMailPresentationError('Choose a Microsoft 365 mail account first.')
      return resolveMicrosoftPresentationAccess(db, { ...input, accountId, effectiveUserId: userId })
    }
    if (!accountId) throw new ConnectedMailPresentationError('Choose a Google mail account first.')
    return resolveGmailPresentationAccess(db, { ...input, accountId, effectiveUserId: userId })
  }
  const access = await readAccess(prisma, input.accountId)
  const authorizePost = async (tx: Prisma.TransactionClient): Promise<void> => {
    // Transfer, disconnect and per-agent grant writers take the corresponding exclusive lock.
    if (access.source !== 'mailbox') {
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${access.accountId}::uuid FOR SHARE`
    } else {
      await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${access.accountId}::uuid FOR SHARE`
    }
    const current = await readAccess(tx, access.accountId)
    if (current.basis.scopeId !== access.basis.scopeId || current.basis.scopeType !== access.basis.scopeType) {
      throw new ConnectedMailPresentationError('That mail account is not available to you.')
    }
  }
  return { ...access, authorizePost }
}

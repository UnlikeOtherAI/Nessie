import { Prisma, type PrismaClient } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError, buildAgentVisibilityWhere } from '@nessie/db'
import { isAdminRole } from '@nessie/schemas'
import {
  normalizeAddress,
  resolveMailboxEndpoints,
  testMailboxConnection,
  type MailSecurity,
} from '@nessie/agent-mail'
// The record and scope shapes are the wire contract, so they live in
// `@nessie/schemas` and are imported here rather than restated — the API
// response and this presenter are one type by construction.
import type {
  MailboxConnectionRecord,
  MailboxConnectionScope,
} from '@nessie/schemas'
import {
  AT_REST_SECRET_PURPOSE,
  sealSecret,
  toEncryptionKeyRing,
} from '@nessie/comms-connect'

import {
  mailboxDialOptions,
  mailboxEndpointsFor,
  type MailboxConnectionRow,
} from './mailbox-connection-endpoints.js'

/**
 * SMTP/IMAP mailbox connection lifecycle — agent email Model A.
 *
 * One implementation, called by the API routes, so nothing forks when a
 * personal-assistant tool later wants to connect a mailbox by conversation.
 *
 * Scope follows the established MCP install rules: a member connects their own
 * mailbox, an owner or admin connects a shared one for a team. The distinction
 * matters because the two are different promises — a personal mailbox is only
 * ever readable by runs acting as that person, while a team mailbox is a shared
 * resource whose reach is decided per agent.
 */

import {
  MailboxConnectionError, mailboxConnectionTestFailure, mailboxConnectionFailureMessage,
  mailboxResolutionRefusal, presentMailboxConnection,
  type MailboxConnectionTestFailure,
} from './mailbox-connection-diagnostics.js'

/** Presentation and protocol diagnosis stay independent from product authority. */
export {
  MailboxConnectionError, isCredentialRejection, mailboxConnectionFailureMessage,
  mailboxConnectionTestFailure, mailboxResolutionRefusal, presentMailboxConnection,
  type MailboxConnectionRefusal, type MailboxConnectionTestFailure,
} from './mailbox-connection-diagnostics.js'

export type ActingMember = { userId: string; role: string }

const mailboxActorAuthority = async (organizationId: string, userId: string) => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId || authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== userId) throw new TeamScopeError()
  return authority
}

/**
 * Every mailbox belongs to the original Team inside the acting organisation.
 */
const assertTeamInOrganization = async (
  _prisma: PrismaClient,
  organizationId: string,
  teamId: string,
): Promise<void> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId || authority.scope.teamId !== teamId) {
    throw new MailboxConnectionError('team_not_found', 'That team is not available in this organisation.')
  }
}

export type CreateMailboxConnectionInput = {
  organizationId: string
  actor: ActingMember
  scope: MailboxConnectionScope
  /** Required for team scope; user scope always binds to the acting person. */
  teamId?: string | null
  label: string
  address: string
  /** Defaults to the address when absent. */
  username?: string | null
  password: string
  /** One hostname for both legs; a leg's own host wins over it. */
  server?: string | null
  /** Anything absent is resolved; anything present is used exactly as given. */
  imapHost?: string | null
  imapPort?: number | null
  imapSecurity?: MailSecurity | null
  smtpHost?: string | null
  smtpPort?: number | null
  smtpSecurity?: MailSecurity | null
}

/**
 * Connect a mailbox.
 *
 * The endpoints are **resolved and proved before anything is written**. A row
 * that has never shown it can read and send is a mailbox an agent will fail at
 * halfway through a task, and the person who connected it would have been told
 * it worked. Resolving first also means a typo in a hostname is a message on
 * the form rather than a broken connection somebody has to notice later.
 *
 * What is stored is what answered, not what was submitted: the caller may send
 * nothing but an address and a password, and the row still carries the exact
 * host, port and transport the successful login used.
 */
export const createMailboxConnection = async (
  prisma: PrismaClient,
  input: CreateMailboxConnectionInput,
  options: { encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput },
): Promise<MailboxConnectionRecord> => {
  const authority = await mailboxActorAuthority(input.organizationId, input.actor.userId)
  if (input.teamId && input.teamId !== authority.scope.teamId) throw new TeamScopeError()
  if (input.scope === 'team' && !isAdminRole(authority.organizationRole)) {
    throw new MailboxConnectionError(
      'not_permitted',
      'Only an owner or admin can connect a shared mailbox for a team.',
    )
  }
  const address = normalizeAddress(input.address)
  if (!address) {
    throw new MailboxConnectionError('invalid_address', 'That is not a valid email address.')
  }
  const teamId = authority.scope.teamId
  await assertTeamInOrganization(prisma, input.organizationId, teamId)

  const username = input.username?.trim() || address
  const resolution = await resolveMailboxEndpoints(
    {
      address,
      password: input.password,
      username,
      ...(input.server ? { server: input.server } : {}),
      imap: {
        host: input.imapHost ?? null,
        port: input.imapPort ?? null,
        security: input.imapSecurity ?? null,
      },
      smtp: {
        host: input.smtpHost ?? null,
        port: input.smtpPort ?? null,
        security: input.smtpSecurity ?? null,
      },
    },
    mailboxDialOptions(),
  )
  await mailboxActorAuthority(input.organizationId, input.actor.userId)
  if (!resolution.imap.ok || !resolution.smtp.ok) throw mailboxResolutionRefusal(resolution)
  const imap = resolution.imap.endpoint
  const smtp = resolution.smtp.endpoint

  try {
    const created = await prisma.$transaction(async (tx) => {
      const connection = await tx.mailboxConnection.create({
        data: {
          address,
          createdByUserId: input.actor.userId,
          imapHost: imap.host,
          imapPort: imap.port,
          imapSecurity: imap.security,
          label: input.label.trim() || address,
          lastVerifiedAt: new Date(),
          organizationId: input.organizationId,
          ownerUserId: input.scope === 'user' ? input.actor.userId : null,
          smtpHost: smtp.host,
          smtpPort: smtp.port,
          smtpSecurity: smtp.security,
          teamId,
          username,
        },
      })
      await tx.mailboxConnectionCredential.create({
        data: {
          connectionId: connection.id,
          secretCiphertext: sealSecret(
            options.encryptionSecret,
            input.password,
            AT_REST_SECRET_PURPOSE.mailboxCredential,
          ),
          keyVersion: toEncryptionKeyRing(options.encryptionSecret).activeVersion,
        },
      })
      return connection
    })
    return presentMailboxConnection({ ...created, agentAccess: [] })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new MailboxConnectionError(
        'address_taken',
        'That mailbox is already connected in this scope.',
      )
    }
    throw error
  }
}

/**
 * Every connection the caller is entitled to see.
 *
 * Inside the original Team, a member sees their own personal mailbox and
 * shared mailboxes. Administration never admits another person's mailbox.
 */
export const listMailboxConnectionsForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; actor: ActingMember },
): Promise<MailboxConnectionRecord[]> => {
  const authority = await mailboxActorAuthority(input.organizationId, input.actor.userId)
  const teamWhere: Prisma.MailboxConnectionWhereInput = { ownerUserId: null }

  const rows = await prisma.mailboxConnection.findMany({
    include: { agentAccess: { select: { agentId: true } } },
    orderBy: { createdAt: 'asc' },
    where: {
      organizationId: input.organizationId, teamId: authority.scope.teamId,
      OR: [{ ownerUserId: input.actor.userId }, teamWhere],
    },
  })
  return rows.map(presentMailboxConnection)
}

/**
 * Connections the caller can actually mutate.
 *
 * Deliberately narrower than `listMailboxConnectionsForUser`: membership grants
 * visibility of a shared mailbox, not authority over it. The Personal
 * Assistant lists through this one because every id it returns is a valid
 * argument to the lifecycle tools — `loadManageableMailboxConnection` refuses a
 * shared mailbox for anyone but an owner or admin, so the broader list was
 * offering a member ids whose every mutation would be refused.
 *
 * The predicate mirrors that refusal exactly: own personal mailbox, or a shared
 * one when the actor manages the organisation.
 */
export const listManageableMailboxConnectionsForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; actor: ActingMember },
): Promise<MailboxConnectionRecord[]> => {
  const authority = await mailboxActorAuthority(input.organizationId, input.actor.userId)
  const sharedWhere: Prisma.MailboxConnectionWhereInput = isAdminRole(authority.organizationRole)
    ? { ownerUserId: null }
    : { id: { in: [] } }

  const rows = await prisma.mailboxConnection.findMany({
    include: { agentAccess: { select: { agentId: true } } },
    orderBy: { createdAt: 'asc' },
    where: {
      organizationId: input.organizationId, teamId: authority.scope.teamId,
      OR: [{ ownerUserId: input.actor.userId }, sharedWhere],
    },
  })
  return rows.map(presentMailboxConnection)
}

/**
 * The connection this caller may administer, or a refusal.
 *
 * One predicate behind every mutation — rename, retest, disconnect, and every
 * agent-access change — so the three can never disagree about who is allowed.
 */
export const loadManageableMailboxConnection = async (
  prisma: PrismaClient,
  input: { organizationId: string; actor: ActingMember; connectionId: string },
): Promise<MailboxConnectionRow> => {
  const authority = await mailboxActorAuthority(input.organizationId, input.actor.userId)
  const connection = await prisma.mailboxConnection.findFirst({
    where: { id: input.connectionId, organizationId: input.organizationId, teamId: authority.scope.teamId },
  })
  if (!connection) {
    throw new MailboxConnectionError('connection_not_found', 'That mailbox connection is gone.')
  }
  const isOwnPersonal = connection.ownerUserId === input.actor.userId
  const isSharedManager = connection.ownerUserId === null && isAdminRole(authority.organizationRole)
  if (!isOwnPersonal && !isSharedManager) {
    throw new MailboxConnectionError(
      'not_permitted',
      'Only the person who connected this mailbox, or an owner or admin for a shared one, can change it.',
    )
  }
  return connection
}

/**
 * Re-run the test against the stored credential and record the verdict.
 *
 * A provider rejection flips the connection to `needs_reauthorization` with the
 * remedy in words. Anything else leaves the status alone: a mail server that is
 * briefly unreachable is not a credential a person needs to re-enter, and
 * saying so would send them to fix something that is not broken.
 */
export const verifyMailboxConnection = async (
  prisma: PrismaClient,
  connection: MailboxConnectionRow,
  options: { encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput },
): Promise<{
  ok: boolean
  detail: string
  failureCode?: Uppercase<MailboxConnectionTestFailure>
}> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.principalKind !== 'user') throw new TeamScopeError()
  const approved = await loadManageableMailboxConnection(prisma, {
    organizationId: authority.scope.organizationId, connectionId: connection.id,
    actor: { userId: authority.scope.principalId, role: authority.organizationRole ?? 'member' },
  })
  const endpoints = await mailboxEndpointsFor(prisma, approved, options.encryptionSecret)
  await freshTeamAuthority()
  try {
    const result = await testMailboxConnection(endpoints, mailboxDialOptions())
    await freshTeamAuthority()
    await prisma.mailboxConnection.update({
      data: { lastVerifiedAt: new Date(), status: 'active', statusReason: null },
      where: { id: connection.id },
    })
    return {
      detail: `${result.folder} is reachable (${result.messagesVisible} messages) and sending works.`,
      ok: true,
    }
  } catch (error) {
    await freshTeamAuthority()
    const failure = mailboxConnectionTestFailure(error)
    const detail = mailboxConnectionFailureMessage(failure)
    if (failure === 'credential_rejected') {
      await prisma.mailboxConnection.update({
        data: { status: 'needs_reauthorization', statusReason: detail },
        where: { id: connection.id },
      })
    }
    return { detail, failureCode: failure.toUpperCase() as Uppercase<MailboxConnectionTestFailure>, ok: false }
  }
}


export const deleteMailboxConnection = async (
  prisma: PrismaClient,
  connectionId: string,
): Promise<void> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.principalKind !== 'user') throw new TeamScopeError()
  await loadManageableMailboxConnection(prisma, { connectionId, organizationId: authority.scope.organizationId,
    actor: { userId: authority.scope.principalId, role: authority.organizationRole ?? 'member' } })
  // The credential and every access row cascade with it, so disconnecting is
  // one act rather than three a caller could half-finish.
  await prisma.mailboxConnection.delete({ where: { id: connectionId } })
}

export const setMailboxAgentAccess = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    connectionId: string
    agentId: string
    grantedByUserId: string
    allowed: boolean
  },
): Promise<void> => {
  const authority = await mailboxActorAuthority(input.organizationId, input.grantedByUserId)
  await loadManageableMailboxConnection(prisma, {
    ...input, actor: { userId: input.grantedByUserId, role: authority.organizationRole ?? 'member' },
  })
  if (!input.allowed) {
    await prisma.mailboxConnectionAgentAccess.deleteMany({
      where: { agentId: input.agentId, connectionId: input.connectionId },
    })
    return
  }
  const agent = await prisma.agent.findFirst({
    select: { id: true },
    where: {
      id: input.agentId,
      organizationId: input.organizationId,
      systemManaged: false, teamId: authority.scope.teamId,
      ...buildAgentVisibilityWhere({ organizationId: input.organizationId, userId: input.grantedByUserId }),
    },
  })
  if (!agent) {
    throw new MailboxConnectionError('agent_not_found', 'That agent is not in this team.')
  }
  await prisma.mailboxConnectionAgentAccess.upsert({
    create: {
      agentId: input.agentId,
      connectionId: input.connectionId,
      grantedByUserId: input.grantedByUserId,
      organizationId: input.organizationId, teamId: authority.scope.teamId,
    },
    update: {},
    where: {
      connectionId_agentId: { agentId: input.agentId, connectionId: input.connectionId },
    },
  })
}

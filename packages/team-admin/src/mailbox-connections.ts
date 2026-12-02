import { Prisma, type PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { captureCommsSourceAuthority } from './comms-source-authority.js'
import { isLiveCommsTeamMember } from './comms-team-membership.js'
import {
  ImapError,
  MailDialError,
  MailWireError,
  normalizeAddress,
  resolveMailboxEndpoints,
  parseMailboxDiscoveryAddress,
  providerForDomain,
  SmtpError,
  type MailboxLegResolution,
  type MailboxResolution,
  type MailSecurity,
} from '@nessie/agent-mail'
// The record and scope shapes are the wire contract, so they live in
// `@nessie/schemas` and are imported here rather than restated — the API
// response and this presenter are one type by construction.
import type {
  AuthorizedActionContext,
  MailboxConnectionDiagnosis,
  MailboxConnectionRecord,
  MailboxConnectionScope,
  MailboxLegDiagnosis,
} from '@nessie/schemas'
import {
  AT_REST_SECRET_PURPOSE,
  sealSecret,
  toEncryptionKeyRing,
} from '@nessie/comms-connect'

import {
  mailboxDialOptions,
  type MailboxConnectionRow,
} from './mailbox-connection-endpoints.js'
import { grantOwnerAssistantMailboxAccess } from './mailbox-agent-access.js'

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

export type MailboxConnectionRefusal =
  | 'not_permitted'
  | 'team_not_found'
  | 'connection_not_found'
  | 'invalid_address'
  | 'address_taken'
  | 'credential_rejected'
  /** An edit that needs the password typed with it: nothing was sent to any mail server. */
  | 'password_required'
  /** Too many sign-in proofs in a short time: nothing was sent to any mail server. */
  | 'rate_limited'
  | 'invalid_certificate'
  | 'server_unavailable'
  | 'test_failed'
  | 'agent_not_found'

export class MailboxConnectionError extends Error {
  constructor(
    readonly refusal: MailboxConnectionRefusal,
    message: string,
    /**
     * Present when the refusal came from resolving endpoints. It is what lets
     * the form ask for the one setting that is still missing instead of
     * offering the whole advanced screen to somebody whose inbox already
     * worked.
     */
    readonly diagnosis?: MailboxConnectionDiagnosis,
  ) {
    super(message)
    this.name = 'MailboxConnectionError'
  }
}

type ConnectionWithAccess = MailboxConnectionRow & {
  agentAccess?: { agentId: string }[]
}

export type MailboxConnectionTestFailure = Extract<
  MailboxConnectionRefusal,
  'credential_rejected' | 'invalid_certificate' | 'server_unavailable' | 'test_failed'
>

const NETWORK_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
])

/**
 * Protocol layers carry structural failure classes. Keep them through the
 * connection boundary rather than deriving a diagnosis from an error message.
 */
export const mailboxConnectionTestFailure = (
  error: unknown,
): MailboxConnectionTestFailure => {
  if (
    (error instanceof ImapError || error instanceof SmtpError)
    && error.kind === 'auth'
  ) return 'credential_rejected'
  if (error instanceof MailDialError && error.kind === 'certificate') {
    return 'invalid_certificate'
  }
  if (
    error instanceof MailDialError
    || error instanceof MailWireError
    || (typeof error === 'object' && error !== null
      && NETWORK_ERROR_CODES.has((error as NodeJS.ErrnoException).code ?? ''))
    || (error instanceof SmtpError && error.kind === 'transient')
  ) return 'server_unavailable'
  return 'test_failed'
}

/**
 * The only diagnostics we persist or show for a mailbox connection.
 *
 * Protocol error text is untrusted provider input: a remote server chooses it,
 * so it can carry credentials, host details, or instructions aimed at whoever
 * reads them — a person on the connector card, or a model that receives the
 * tool failure. Keep the failure classification, never the provider's wording.
 */
export const mailboxConnectionFailureMessage = (
  failure: MailboxConnectionTestFailure,
): string => {
  switch (failure) {
    case 'credential_rejected':
      return 'The email address or password was not accepted.'
    case 'invalid_certificate':
      return 'We cannot connect securely to this mail server.'
    case 'server_unavailable':
      return 'The mail server is temporarily unavailable.'
    default:
      return 'The mailbox connection test could not be completed.'
  }
}

/**
 * A row may predate the structural-diagnostics boundary, or be written by a
 * path that has not been through it. A presenter is a security boundary too,
 * so it derives the remedy from `status` instead of ever returning the stored
 * text verbatim.
 */
const mailboxConnectionStatusMessage = (
  status: MailboxConnectionRecord['status'],
): string | null =>
  status === 'needs_reauthorization'
    ? mailboxConnectionFailureMessage('credential_rejected')
    : null

/**
 * The presenter. It cannot emit the credential — the password lives in a
 * separate table that no read here joins — and it is the only shape that
 * reaches a browser.
 */
export const presentMailboxConnection = (
  connection: ConnectionWithAccess,
): MailboxConnectionRecord => ({
  address: connection.address,
  agentIds: (connection.agentAccess ?? []).map((row) => row.agentId),
  createdByUserId: connection.createdByUserId,
  id: connection.id,
  imapHost: connection.imapHost,
  imapPort: connection.imapPort,
  imapSecurity: connection.imapSecurity,
  label: connection.label,
  lastVerifiedAt: connection.lastVerifiedAt?.toISOString() ?? null,
  ownerUserId: connection.ownerUserId,
  scope: connection.ownerUserId ? 'user' : 'team',
  smtpHost: connection.smtpHost,
  smtpPort: connection.smtpPort,
  smtpSecurity: connection.smtpSecurity,
  status: connection.status,
  statusReason: mailboxConnectionStatusMessage(connection.status),
  teamId: connection.teamId,
  username: connection.username,
})

/**
 * One leg's outcome, in the shape a browser receives. The endpoint it names is
 * either a hostname the person typed or one derived from their own address
 * domain — the resolver has no other source — so naming it tells them which
 * server we mean without disclosing anything they did not already supply.
 */
const legDiagnosis = (leg: MailboxLegResolution): MailboxLegDiagnosis => {
  if (leg.ok) {
    return { host: leg.endpoint.host, ok: true, port: leg.endpoint.port }
  }
  const last = leg.tried.at(-1)
  return {
    failure: leg.failure,
    ok: false,
    ...(last ? { host: last.host, port: last.port } : {}),
  }
}

const INCOMING = 'incoming mail (IMAP) server'
const OUTGOING = 'outgoing mail (SMTP) server'

/**
 * What to say when endpoints could not be resolved.
 *
 * Deliberately per leg. "Could not connect this mailbox" is true of every
 * failure and therefore useless: a person whose inbox was reached and whose
 * sending was not needs to be told that, because the only thing left to fix is
 * one server. The refusal code still collapses to the four the API already
 * maps, so nothing downstream has to learn a new vocabulary — the detail rides
 * on `diagnosis` instead.
 */
export const mailboxResolutionRefusal = (
  resolution: MailboxResolution,
): MailboxConnectionError => {
  const diagnosis: MailboxConnectionDiagnosis = {
    imap: legDiagnosis(resolution.imap),
    smtp: legDiagnosis(resolution.smtp),
  }
  const failures = [resolution.imap, resolution.smtp]
    .filter((leg): leg is Extract<MailboxLegResolution, { ok: false }> => !leg.ok)

  if (failures.some((leg) => leg.failure === 'credential_rejected')) {
    return new MailboxConnectionError(
      'credential_rejected',
      'The email address or password was not accepted.',
      diagnosis,
    )
  }
  if (failures.some((leg) => leg.failure === 'insecure')) {
    const host = failures.find((leg) => leg.failure === 'insecure')?.tried.at(-1)?.host
    return new MailboxConnectionError(
      'invalid_certificate',
      host
        ? `We reached ${host} but could not open a secure connection to it.`
        : 'We cannot connect securely to this mail server.',
      diagnosis,
    )
  }

  // A hostname that produced no candidate at all was refused before any dial —
  // it is not a public mail hostname. Reporting that as "nothing answered"
  // would send somebody hunting for a network fault they do not have.
  if (failures.every((leg) => leg.failure === 'no_candidate')) {
    return new MailboxConnectionError(
      'invalid_address',
      'That mail server name cannot be used. Enter a public host name, such as '
        + 'mail.company.com.',
      diagnosis,
    )
  }

  // Naming the leg that *did* work is the useful half: it tells the person the
  // password is right and the only thing left to fix is one host or port.
  const reached = resolution.imap.ok ? INCOMING : resolution.smtp.ok ? OUTGOING : null
  const missing = resolution.imap.ok ? OUTGOING : INCOMING
  const message = reached === null
    ? 'We could not find a mail server for this address. Enter its settings to continue.'
    : `We connected to your ${reached}, but could not reach an ${missing}. `
      + 'Enter its settings to continue.'
  return new MailboxConnectionError('server_unavailable', message, diagnosis)
}

const MANAGER_ROLES = new Set(['owner', 'admin'])

/**
 * The person acting, their role and the team they stand in. A team's shared
 * mailbox is reached only from that team, for an owner or admin too
 * (docs/standards/team-model.md).
 */
export type ActingMember = { userId: string; role: string; teamId: string; sourceActor?: AuthorizedActionContext }

/**
 * A team-scope connection needs a team inside the acting organisation. Teams
 * hang off projects, so the organisation is one join away and is checked rather
 * than assumed — the id arrives from a request body.
 */
const assertTeamInOrganization = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
  /** The team the actor stands in: a body naming any other is refused. */
  selectedTeamId: string,
): Promise<void> => {
  const team = teamId === selectedTeamId
    ? await prisma.team.findFirst({
      select: { id: true },
      where: { id: teamId, project: { organizationId } },
    })
    : null
  if (!team) {
    throw new MailboxConnectionError('team_not_found', 'That team is not in this team.')
  }
}

export type CreateMailboxConnectionInput = {
  organizationId: string
  actor: ActingMember
  scope: MailboxConnectionScope
  clientsOnly?: true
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

type MailboxLegInput = { host?: string | null; port?: number | null; security?: MailSecurity | null }

/**
 * Resolve and prove a mailbox's sign-in: the one path a connect and an edit
 * share, so an edited mailbox is held to exactly what a new one is.
 *
 * A Clients-only mailbox (`restricted`) signs in as its own address, on its
 * provider's registered servers or its own domain's, because a member connects
 * it without an administrator: it must not become a way to aim a team
 * credential at an arbitrary host.
 */
export const resolveMailboxSignIn = async (input: {
  address: string
  restricted: boolean
  username?: string | null
  password: string
  server?: string | null
  imapHost?: string | null
  imapPort?: number | null
  imapSecurity?: MailSecurity | null
  smtpHost?: string | null
  smtpPort?: number | null
  smtpSecurity?: MailSecurity | null
}) => {
  const { address } = input
  const username = input.username?.trim() || address
  if (input.restricted && username.toLowerCase() !== address) {
    throw new MailboxConnectionError('invalid_address', 'Sign in with the address you want to connect.')
  }
  const domain = input.restricted ? parseMailboxDiscoveryAddress(address).domain : null
  const provider = domain ? providerForDomain(domain) : undefined
  const registered = provider?.passwordConfig
  if (domain && !registered && [input.server, input.imapHost, input.smtpHost].some((host) => {
    const hostname = host?.trim().toLowerCase().replace(/\.$/, '')
    return hostname && hostname !== domain && !hostname.endsWith('.' + domain)
  })) {
    throw new MailboxConnectionError('not_permitted', 'Use a mail server on your email address’s domain.')
  }
  const password = provider?.family === 'google' ? input.password.replaceAll(' ', '') : input.password
  const leg = (host?: string | null, port?: number | null, security?: MailSecurity | null): MailboxLegInput =>
    ({ host: host ?? null, port: port ?? null, security: security ?? null })
  const resolution = await resolveMailboxEndpoints(
    {
      address,
      password,
      username,
      ...(input.server ? { server: input.server } : {}),
      imap: registered?.imap ?? leg(input.imapHost, input.imapPort, input.imapSecurity),
      smtp: registered?.smtp ?? leg(input.smtpHost, input.smtpPort, input.smtpSecurity),
    },
    mailboxDialOptions(),
  )
  if (!resolution.imap.ok || !resolution.smtp.ok) throw mailboxResolutionRefusal(resolution)
  return { imap: resolution.imap.endpoint, password, smtp: resolution.smtp.endpoint, username }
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
  const address = normalizeAddress(input.address)
  if (!address) {
    throw new MailboxConnectionError('invalid_address', 'That is not a valid email address.')
  }
  const teamId = input.scope === 'team' ? (input.teamId ?? null) : null
  const restrictedSetup = input.scope === 'team' && input.clientsOnly === true
  if (input.scope === 'team' && !restrictedSetup && !MANAGER_ROLES.has(input.actor.role)) {
    throw new MailboxConnectionError('not_permitted', 'Only an owner or admin can connect a shared mailbox for a team.')
  }
  const membership = {
    organizationId: input.organizationId,
    teamId: input.actor.teamId,
    userId: input.actor.userId,
    uoaTeamRoles: input.actor.sourceActor?.actionContext.uoaTeamRoles,
  }
  if (input.scope === 'team') {
    if (!teamId) {
      throw new MailboxConnectionError('team_not_found', 'Choose a team for this mailbox.')
    }
    await assertTeamInOrganization(prisma, input.organizationId, teamId, input.actor.teamId)
    if (restrictedSetup && !await isLiveCommsTeamMember(prisma, membership)) {
      throw new MailboxConnectionError('not_permitted', 'Join this team before connecting a mailbox.')
    }
  }

  const { imap, password, smtp, username } = await resolveMailboxSignIn({ ...input, address,
    restricted: restrictedSetup })

  try {
    const created = await prisma.$transaction(async (tx) => {
      if (restrictedSetup && !await isLiveCommsTeamMember(tx, membership)) {
        throw new MailboxConnectionError('not_permitted', 'Join this team before connecting a mailbox.')
      }
      const connection = await tx.mailboxConnection.create({
        data: {
          address,
          authorizationOrigin: await captureCommsSourceAuthority(tx, { organizationId: input.organizationId,
            teamId: input.actor.teamId, userId: input.actor.userId }, input.actor.sourceActor),
          createdByUserId: input.actor.userId,
          clientsOnly: restrictedSetup,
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
            password,
            AT_REST_SECRET_PURPOSE.mailboxCredential,
          ),
          keyVersion: toEncryptionKeyRing(options.encryptionSecret).activeVersion,
        },
      })
      // A private mailbox is its owner's assistant's to work in from the start.
      const agentIds = connection.ownerUserId ? await grantOwnerAssistantMailboxAccess(tx, {
        connectionId: connection.id, organizationId: input.organizationId,
        ownerUserId: connection.ownerUserId, source: 'mailbox',
      }) : []
      return { ...connection, agentAccess: agentIds.map((agentId) => ({ agentId })) }
    })
    return presentMailboxConnection(created)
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
 * A member sees their own mailboxes plus the selected team's shared ones when
 * they belong to it, and a manager sees the selected team's shared mailboxes —
 * never another team's, and never another person's personal mailbox, whatever
 * their role.
 */
export const listMailboxConnectionsForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; actor: ActingMember },
): Promise<MailboxConnectionRecord[]> => {
  const org = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  let member = false
  if (org?.externalOrgId) {
    const actor = input.actor.sourceActor
    if (actor?.actor.actorId === input.actor.userId && actor.tenant.organizationId === input.organizationId
      && actor.tenant.teamId === input.actor.teamId) {
      const decision = await consumeActorHumanAuthority(prisma, actor)
      member = decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
        && decision.entitlements.teamIds.includes(input.actor.teamId)
    }
  } else if (org) {
    member = MANAGER_ROLES.has(input.actor.role) || Boolean(await prisma.teamMember.findFirst({
      select: { teamId: true },
      where: {
        teamId: input.actor.teamId, team: { project: { organizationId: input.organizationId } },
        userId: input.actor.userId,
      },
    }))
  }
  const teamWhere: Prisma.MailboxConnectionWhereInput = member
    ? { teamId: input.actor.teamId, OR: [{ clientsOnly: false }, { createdByUserId: input.actor.userId }] }
    : { id: { in: [] } }

  const rows = await prisma.mailboxConnection.findMany({
    include: { agentAccess: { select: { agentId: true } } },
    orderBy: { createdAt: 'asc' },
    where: {
      organizationId: input.organizationId,
      OR: [{ ownerUserId: input.actor.userId }, teamWhere],
    },
  })
  return rows.map(presentMailboxConnection)
}

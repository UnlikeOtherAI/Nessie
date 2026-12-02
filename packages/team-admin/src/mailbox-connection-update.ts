import type { PrismaClient } from '@prisma/client'
import type { MailSecurity } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret, toEncryptionKeyRing } from '@nessie/comms-connect'
import type { MailboxConnectionRecord } from '@nessie/schemas'

import { captureCommsSourceAuthority } from './comms-source-authority.js'
import { isLiveCommsTeamMember } from './comms-team-membership.js'
import {
  MailboxCredentialMissingError,
  mailboxEndpointsFor,
  type MailboxConnectionRow,
} from './mailbox-connection-endpoints.js'
import {
  MailboxConnectionError,
  presentMailboxConnection,
  resolveMailboxSignIn,
  type ActingMember,
} from './mailbox-connections.js'

/**
 * Editing a connected mailbox in place.
 *
 * Until this existed the only way to rename a mailbox, or to give it the new
 * password its provider now wants, was to disconnect and connect it again,
 * which threw away its agent grants, its incoming-mail actions and, for a
 * Clients channel, the channel itself. An edit keeps the row and everything
 * that hangs off it.
 *
 * The address is the mailbox's identity and is never changed here.
 */

const MANAGER_ROLES = new Set(['owner', 'admin'])

const gone = () => new MailboxConnectionError('connection_not_found', 'That mailbox connection is gone.')

type Target = { organizationId: string; actor: ActingMember; connectionId: string }

/**
 * Who may edit a connected mailbox, wherever it is listed:
 *
 *  - a person's own mailbox: that person, and nobody else whatever their role;
 *  - a team's shared mailbox: an owner or admin standing in that team, or
 *    whoever manages its Clients channel (the member who shared it holds that
 *    grant);
 *  - an address a member connected for Clients only: whoever manages its
 *    channel, or the member who connected it while it has no channel yet.
 *
 * A disconnected Clients address has no credential left to edit; connecting it
 * again is its own flow.
 */
export const loadEditableMailboxConnection = async (
  prisma: PrismaClient,
  input: Target,
): Promise<MailboxConnectionRow> => {
  const { actor } = input
  const connection = await prisma.mailboxConnection.findFirst({
    where: { id: input.connectionId, organizationId: input.organizationId },
  })
  if (!connection || connection.status === 'disabled') throw gone()
  if (connection.ownerUserId) {
    if (connection.ownerUserId !== actor.userId) throw gone()
    return connection
  }
  if (connection.teamId !== actor.teamId) throw gone()
  if (!connection.clientsOnly && MANAGER_ROLES.has(actor.role)) return connection

  const channel = await prisma.commsEndpoint.findUnique({
    select: { grants: { select: { id: true }, where: { role: 'manager', userId: actor.userId } } },
    where: { mailboxConnectionId: connection.id },
  })
  const manages = channel
    ? channel.grants.length > 0
    : connection.clientsOnly && connection.createdByUserId === actor.userId
  const member = manages && await isLiveCommsTeamMember(prisma, {
    organizationId: input.organizationId,
    teamId: actor.teamId,
    uoaTeamRoles: actor.sourceActor?.actionContext.uoaTeamRoles,
    userId: actor.userId,
  })
  if (!member) {
    // A Clients-only address is invisible to everybody but its managers.
    if (connection.clientsOnly) throw gone()
    throw new MailboxConnectionError('not_permitted', 'Only an owner or admin can change a shared mailbox.')
  }
  return connection
}

/** The record an edit form starts from, for exactly the people who may save it. */
export const readEditableMailboxConnection = async (
  prisma: PrismaClient,
  input: Target,
): Promise<MailboxConnectionRecord> => {
  const connection = await loadEditableMailboxConnection(prisma, input)
  const agentAccess = await prisma.mailboxConnectionAgentAccess.findMany({
    select: { agentId: true }, where: { connectionId: connection.id },
  })
  return presentMailboxConnection({ ...connection, agentAccess })
}

export type UpdateMailboxConnectionInput = Target & {
  label?: string | undefined
  username?: string | undefined
  /** Absent keeps the stored password. */
  password?: string | undefined
  imapHost?: string | undefined
  imapPort?: number | undefined
  imapSecurity?: MailSecurity | undefined
  smtpHost?: string | undefined
  smtpPort?: number | undefined
  smtpSecurity?: MailSecurity | undefined
}

const SIGN_IN_FIELDS = [
  'username', 'password', 'imapHost', 'imapPort', 'imapSecurity', 'smtpHost', 'smtpPort', 'smtpSecurity',
] as const

type StoredLeg = { host: string; port: number; security: MailSecurity }

const movesHost = (stored: string, host: string | undefined): host is string =>
  host !== undefined && host.trim().toLowerCase() !== stored.toLowerCase()

/**
 * A leg moved to another host is resolved afresh, because the old port and
 * transport belonged to the old server. A leg left where it is keeps what
 * already answered, so changing only the password dials one exact endpoint.
 */
const editedLeg = (
  stored: StoredLeg,
  host: string | undefined,
  port: number | undefined,
  security: MailSecurity | undefined,
) => movesHost(stored.host, host)
  ? { host: host.trim(), port: port ?? null, security: security ?? null }
  : { host: stored.host, port: port ?? stored.port, security: security ?? stored.security }

/**
 * Save an edit.
 *
 * A rename is written as it stands. Anything that changes how Nessie signs in
 * is **proved before it is saved**, through the same resolution a new
 * connection goes through: a wrong password or an unreachable server is a
 * message on the form and the working connection stays as it was. Proving it
 * also clears a `needs_reauthorization` state, which is the reason most people
 * open this form.
 *
 * **A stored password is only ever sent to the hosts it was proved on.**
 * Moving a server to another host needs the password in the same request,
 * typed by the person: otherwise an edit, made by a program or a model talked
 * into it, would be a way to have Nessie hand a mailbox's password to any host
 * named in a field. Programs cannot name a host at all (their schema has none);
 * this refusal is what holds if one ever could.
 *
 * The revision advances with the sign-in, as it does on a successful Test, so
 * work captured against the old credential cannot finish against the new one,
 * and the arrival watcher's lease is dropped so it dials the new endpoints.
 */
export const updateMailboxConnection = async (
  prisma: PrismaClient,
  input: UpdateMailboxConnectionInput,
  options: {
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    /** Injectable only at the transport boundary, as the connection test is. */
    resolveSignIn?: typeof resolveMailboxSignIn
  },
): Promise<MailboxConnectionRecord> => {
  const connection = await loadEditableMailboxConnection(prisma, input)
  const label = input.label?.trim() || undefined
  const signsIn = SIGN_IN_FIELDS.some((field) => input[field] !== undefined)

  if (input.password === undefined
    && (movesHost(connection.imapHost, input.imapHost) || movesHost(connection.smtpHost, input.smtpHost))) {
    throw new MailboxConnectionError('credential_rejected',
      'Enter the mailbox password to move it to another mail server.')
  }

  let proved: Awaited<ReturnType<typeof resolveMailboxSignIn>> | null = null
  if (signsIn) {
    const password = input.password ?? await mailboxEndpointsFor(prisma, connection, options.encryptionSecret)
      .then((stored) => stored.password)
      .catch((error: unknown) => {
        if (!(error instanceof MailboxCredentialMissingError)) throw error
        throw new MailboxConnectionError('credential_rejected', 'Enter the password for this mailbox.')
      })
    const imap = editedLeg({ host: connection.imapHost, port: connection.imapPort, security: connection.imapSecurity },
      input.imapHost, input.imapPort, input.imapSecurity)
    const smtp = editedLeg({ host: connection.smtpHost, port: connection.smtpPort, security: connection.smtpSecurity },
      input.smtpHost, input.smtpPort, input.smtpSecurity)
    proved = await (options.resolveSignIn ?? resolveMailboxSignIn)({
      address: connection.address,
      imapHost: imap.host, imapPort: imap.port, imapSecurity: imap.security,
      password,
      restricted: connection.clientsOnly,
      smtpHost: smtp.host, smtpPort: smtp.port, smtpSecurity: smtp.security,
      username: input.username ?? connection.username,
    })
  }

  const updated = await prisma.$transaction(async (tx) => {
    const signIn = proved ? {
      authorizationOrigin: await captureCommsSourceAuthority(tx, {
        organizationId: input.organizationId, teamId: input.actor.teamId, userId: input.actor.userId,
      }, input.actor.sourceActor),
      eventClaimId: null,
      eventLeaseUntil: null,
      eventRetryAt: null,
      imapHost: proved.imap.host,
      imapPort: proved.imap.port,
      imapSecurity: proved.imap.security,
      lastVerifiedAt: new Date(),
      ownershipRevision: { increment: 1 },
      smtpHost: proved.smtp.host,
      smtpPort: proved.smtp.port,
      smtpSecurity: proved.smtp.security,
      status: 'active' as const,
      statusReason: null,
      username: proved.username,
    } : {}
    // The captured owner, team and revision: an edit never lands on a mailbox
    // that was handed over, shared or re-authorized while it was being proved.
    const changed = await tx.mailboxConnection.updateMany({
      data: { ...(label ? { label } : {}), ...signIn },
      where: {
        id: connection.id, organizationId: connection.organizationId, ownerUserId: connection.ownerUserId,
        ownershipRevision: connection.ownershipRevision, status: { not: 'disabled' }, teamId: connection.teamId,
      },
    })
    if (changed.count !== 1) {
      throw new MailboxConnectionError('connection_not_found', 'That mailbox connection is no longer available to you.')
    }
    if (proved && input.password !== undefined) {
      const sealed = {
        keyVersion: toEncryptionKeyRing(options.encryptionSecret).activeVersion,
        secretCiphertext: sealSecret(
          options.encryptionSecret, proved.password, AT_REST_SECRET_PURPOSE.mailboxCredential,
        ),
      }
      await tx.mailboxConnectionCredential.upsert({
        create: { connectionId: connection.id, ...sealed }, update: sealed, where: { connectionId: connection.id },
      })
    }
    // In Clients the mailbox is read by its channel's name: one name, not two.
    if (label) await tx.commsEndpoint.updateMany({ data: { label }, where: { mailboxConnectionId: connection.id } })
    return tx.mailboxConnection.findUniqueOrThrow({
      include: { agentAccess: { select: { agentId: true } } }, where: { id: connection.id },
    })
  })
  return presentMailboxConnection(updated)
}

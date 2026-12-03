import type { PrismaClient } from '@prisma/client'
import { parseMailboxDiscoveryAddress, providerForDomain, type MailSecurity } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret, toEncryptionKeyRing } from '@nessie/comms-connect'
import { countRateLimitHit, rateLimitKeyHash, type FixedWindowRule } from '@nessie/db'
import {
  EditableMailboxConnectionSchema, type EditableMailboxConnection, type MailboxConnectionRecord,
} from '@nessie/schemas'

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
const PROOFS_PER_MAILBOX = { max: 10, windowMs: 10 * 60_000 }
const PROOFS_PER_PERSON = { max: 30, windowMs: 10 * 60_000 }

const gone = () => new MailboxConnectionError('connection_not_found', 'That mailbox connection is gone.')
const changed = () => new MailboxConnectionError(
  'connection_not_found', 'That mailbox connection is no longer available to you.')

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
 *
 * `canChangeServers` (hosts, ports and transport) and `canChangeUsername` say
 * whether that person may also change **where and as whom** the mailbox signs
 * in. A member who shared their mailbox with the team proved, by two
 * challenges, that this credential receives and sends as this exact address
 * (`docs/standards/clients-mailbox-enrollment.md`). Managing the channel
 * afterwards must not be a way round that proof, so a channel manager who is
 * not an owner or admin may rename the mailbox and give it a new password on
 * the servers already proved, and nothing more. An owner or admin connects a
 * team mailbox on any server to begin with. A Clients-only address always
 * signs in as itself, so its username is fixed; `resolveMailboxSignIn` holds
 * its servers to its own domain, or to its provider's registered ones, which
 * no field can change.
 */
export type MailboxEditAuthority = { canChangeServers: boolean; canChangeUsername: boolean }

/** How the editor was admitted, which decides what the save may renew and must recheck. */
type Admission = MailboxEditAuthority & {
  connection: MailboxConnectionRow
  /** The Clients channel whose manager grant admitted this editor, when one did. */
  managedChannelId: string | null
  /** The owner of a private mailbox, or an owner or admin for a team's. */
  principal: boolean
}

const FULL: MailboxEditAuthority = { canChangeServers: true, canChangeUsername: true }

/**
 * The rule itself, from facts its callers already hold, so the Clients channel
 * that offers **Edit** and the route that saves one cannot answer differently.
 * `managesChannel` is null while the mailbox has no Clients channel. The team a
 * shared mailbox belongs to, and live membership of it, are the caller's to
 * check: the route does, and a channel is only listed inside its team.
 */
export const mailboxEditAuthority = (
  mailbox: { ownerUserId: string | null; clientsOnly: boolean; createdByUserId: string | null },
  viewer: { userId: string; admin: boolean; managesChannel: boolean | null },
): MailboxEditAuthority | null => {
  if (mailbox.ownerUserId) return mailbox.ownerUserId === viewer.userId ? FULL : null
  if (!mailbox.clientsOnly && viewer.admin) return FULL
  const manages = viewer.managesChannel ?? (mailbox.clientsOnly && mailbox.createdByUserId === viewer.userId)
  return manages ? { canChangeServers: mailbox.clientsOnly, canChangeUsername: false } : null
}

/** A Clients-only address on a registered provider uses that provider's servers, whatever is typed. */
const usesRegisteredServers = (connection: MailboxConnectionRow): boolean => connection.clientsOnly
  && providerForDomain(parseMailboxDiscoveryAddress(connection.address).domain)?.passwordConfig !== undefined

const editableMailbox = async (
  prisma: PrismaClient,
  input: Target,
): Promise<Admission> => {
  const { actor } = input
  const connection = await prisma.mailboxConnection.findFirst({
    where: { id: input.connectionId, organizationId: input.organizationId },
  })
  if (!connection || connection.status === 'disabled') throw gone()
  const admin = MANAGER_ROLES.has(actor.role)
  if (connection.ownerUserId) {
    const own = mailboxEditAuthority(connection, { admin, managesChannel: null, userId: actor.userId })
    if (!own) throw gone()
    return { ...own, connection, managedChannelId: null, principal: true }
  }
  if (connection.teamId !== actor.teamId) throw gone()
  if (!connection.clientsOnly && admin) return { ...FULL, connection, managedChannelId: null, principal: true }

  const channel = await prisma.commsEndpoint.findUnique({
    select: { id: true, grants: { select: { id: true }, where: { role: 'manager', userId: actor.userId } } },
    where: { mailboxConnectionId: connection.id },
  })
  const authority = mailboxEditAuthority(connection, {
    admin, managesChannel: channel ? channel.grants.length > 0 : null, userId: actor.userId,
  })
  if (!authority || !await isLiveCommsTeamMember(prisma, {
    organizationId: input.organizationId,
    teamId: actor.teamId,
    uoaTeamRoles: actor.sourceActor?.actionContext.uoaTeamRoles,
    userId: actor.userId,
  })) {
    // A Clients-only address is invisible to everybody but its managers.
    if (connection.clientsOnly) throw gone()
    throw new MailboxConnectionError('not_permitted', 'Only an owner or admin can change a shared mailbox.')
  }
  return {
    canChangeServers: authority.canChangeServers && !usesRegisteredServers(connection),
    canChangeUsername: authority.canChangeUsername,
    connection, managedChannelId: channel?.id ?? null, principal: false,
  }
}

export const loadEditableMailboxConnection = async (
  prisma: PrismaClient,
  input: Target,
): Promise<MailboxConnectionRow> => (await editableMailbox(prisma, input)).connection

/**
 * The record an edit form starts from, for exactly the people who may save it,
 * with whether they may move it to other servers or another username. It
 * carries no agent list: a channel manager edits a mailbox without being told
 * who else may use it.
 */
export const readEditableMailboxConnection = async (
  prisma: PrismaClient,
  input: Target,
): Promise<EditableMailboxConnection> => {
  const { canChangeServers, canChangeUsername, connection } = await editableMailbox(prisma, input)
  // The schema is the contract: it keeps the record's fields and drops the agent list.
  return EditableMailboxConnectionSchema.parse({
    ...presentMailboxConnection(connection), canChangeServers, canChangeUsername, clientsOnly: connection.clientsOnly,
  })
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
 * That promise has to hold between two edits as well. The endpoints and the
 * stored password are two reads, and another edit that moves the mailbox and
 * rotates its password may commit between them, which would pair the new
 * password with the old servers. So the stored password is used only once the
 * row is read again and found unchanged; a sign-in change always advances the
 * revision in the transaction that seals its password.
 *
 * The revision advances with the sign-in, as it does on a successful Test, so
 * work captured against the old credential cannot finish against the new one,
 * and the arrival watcher's lease is dropped so it dials the new endpoints.
 * Who stands behind the mailbox for unattended work is renewed only by an
 * editor who could have connected it: a channel manager's new password must
 * not replace the owner or admin the watcher answers to, or arrivals stop.
 */
export const updateMailboxConnection = async (
  prisma: PrismaClient,
  input: UpdateMailboxConnectionInput,
  options: {
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    resolveSignIn?: typeof resolveMailboxSignIn
    checkProofRate?: (bucket: string, rule: FixedWindowRule, identity: string) => Promise<{ limited: boolean }>
  },
): Promise<MailboxConnectionRecord> => {
  const admission = await editableMailbox(prisma, input)
  const { canChangeServers, canChangeUsername, connection } = admission
  const label = input.label?.trim() || undefined
  const signsIn = SIGN_IN_FIELDS.some((field) => input[field] !== undefined)
  const movesServer = movesHost(connection.imapHost, input.imapHost)
    || movesHost(connection.smtpHost, input.smtpHost)
  const changesTransport = (input.imapPort !== undefined && input.imapPort !== connection.imapPort)
    || (input.smtpPort !== undefined && input.smtpPort !== connection.smtpPort)
    || (input.imapSecurity !== undefined && input.imapSecurity !== connection.imapSecurity)
    || (input.smtpSecurity !== undefined && input.smtpSecurity !== connection.smtpSecurity)
  const changesUsername = input.username !== undefined && input.username.trim() !== connection.username

  if ((movesServer || changesTransport) && !canChangeServers) {
    throw new MailboxConnectionError('not_permitted', connection.clientsOnly
      ? 'This mailbox uses its provider’s own mail servers.'
      : 'Only an owner or admin can change a shared mailbox’s mail servers.')
  }
  if (changesUsername && !canChangeUsername) {
    throw new MailboxConnectionError('not_permitted', connection.clientsOnly
      ? 'This mailbox signs in as its own address.'
      : 'Only an owner or admin can change a shared mailbox’s username.')
  }
  if (input.password === undefined && movesServer) {
    throw new MailboxConnectionError('password_required',
      'Enter the mailbox password to move it to another mail server.')
  }

  let proved: Awaited<ReturnType<typeof resolveMailboxSignIn>> | null = null
  if (signsIn) {
    const password = input.password ?? await mailboxEndpointsFor(prisma, connection, options.encryptionSecret)
      .then((stored) => stored.password)
      .catch((error: unknown) => {
        if (!(error instanceof MailboxCredentialMissingError)) throw error
        throw new MailboxConnectionError('password_required', 'Enter the password for this mailbox.')
      })
    if (input.password === undefined && !await prisma.mailboxConnection.findFirst({
      select: { id: true },
      where: {
        id: connection.id, imapHost: connection.imapHost, imapPort: connection.imapPort,
        ownershipRevision: connection.ownershipRevision, smtpHost: connection.smtpHost,
        smtpPort: connection.smtpPort, username: connection.username,
      },
    })) throw changed()
    const imap = editedLeg({ host: connection.imapHost, port: connection.imapPort, security: connection.imapSecurity },
      input.imapHost, input.imapPort, input.imapSecurity)
    const smtp = editedLeg({ host: connection.smtpHost, port: connection.smtpPort, security: connection.smtpSecurity },
      input.smtpHost, input.smtpPort, input.smtpSecurity)
    // Every edit surface shares a budget for outbound sign-in attempts, even when the proof fails.
    const checkProofRate = options.checkProofRate ?? ((bucket, rule, identity) =>
      countRateLimitHit(prisma, { bucket, rule, keyHash: rateLimitKeyHash(bucket, identity) }))
    const person = input.actor.userId
    const personBudget = await checkProofRate('mailbox.edit.proof.person', PROOFS_PER_PERSON, person)
    const mailboxBudget = await checkProofRate(
      'mailbox.edit.proof.mailbox', PROOFS_PER_MAILBOX, `${person}:${connection.id}`)
    if (personBudget.limited || mailboxBudget.limited) {
      throw new MailboxConnectionError('rate_limited',
        'Too many sign-in checks for this mailbox. Try again in a few minutes.')
    }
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
    // A manager grant taken away while the edit was being proved does not save it:
    // the same lock a grant change takes, then the grant read again.
    if (admission.managedChannelId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${admission.managedChannelId}))`
      if (!await tx.commsEndpointGrant.findFirst({
        select: { id: true },
        where: { endpointId: admission.managedChannelId, role: 'manager', userId: input.actor.userId },
      })) throw changed()
    }
    const signIn = proved ? {
      ...(admission.principal ? { authorizationOrigin: await captureCommsSourceAuthority(tx, {
        organizationId: input.organizationId, teamId: input.actor.teamId, userId: input.actor.userId,
      }, input.actor.sourceActor) } : {}),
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
    const saved = await tx.mailboxConnection.updateMany({
      data: { ...(label ? { label } : {}), ...signIn },
      where: {
        id: connection.id, organizationId: connection.organizationId, ownerUserId: connection.ownerUserId,
        ownershipRevision: connection.ownershipRevision, status: { not: 'disabled' }, teamId: connection.teamId,
      },
    })
    if (saved.count !== 1) throw changed()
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

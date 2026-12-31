import { createHash } from 'node:crypto'
import { isLiveCommsTeamMember } from '@nessie/runtime'
import type { AgentAccessScope, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { hasAnyMailAccessScope } from '../../mcp/scopes.js'
import {
  mailActorOf,
  readableMailboxBindings,
  type MailboxReach,
  type MailboxSourceBinding,
  type MailboxSourceKind,
} from './mailbox-selection.js'

/**
 * The mailboxes a connected program may read, decided afresh on every call.
 *
 * A grant names one typed source in one of the credential's teams together
 * with the owner, Google subject and generation the person saw at consent. It
 * is usable only while the credential is live and holds `mail_read`, the call
 * runs in that grant's team, and the ordinary Mail reader still offers the
 * source to the same person with the same identity and generation. A
 * transfer, disconnect, reconnection or password reauthorization advances the
 * generation, and generations never go backwards, so a stale grant can never
 * become usable again; widening access always takes a fresh approval
 * (docs/plans/2026-11-23-mailbox-mcp.md).
 */

export type GrantedMailbox = {
  accountId: string
  address: string
  canCompose?: boolean
  canSend?: boolean
  /** The grant row for this consent version; stable while the grant is live. */
  grantId: string
  label: string
  scope: 'personal' | 'shared'
  source: MailboxSourceKind
  status?: 'active' | 'needs_reauthorization' | 'disabled'
}

type GrantRow = {
  commsConnectionId: string | null
  id: string
  mailboxConnectionId: string | null
  ownerUserId: string | null
  providerAccountId: string | null
  source: MailboxSourceKind
  sourceRevision: number
}

const grantSelect = {
  commsConnectionId: true,
  id: true,
  mailboxConnectionId: true,
  ownerUserId: true,
  providerAccountId: true,
  source: true,
  sourceRevision: true,
} as const

const sourceIdOf = (grant: Pick<GrantRow, 'commsConnectionId' | 'mailboxConnectionId' | 'source'>): string | null =>
  grant.source === 'gmail' || grant.source === 'microsoft' ? grant.commsConnectionId : grant.mailboxConnectionId

/** Whether a grant still names exactly this live source, as captured. */
const bindsTo = (grant: GrantRow, binding: MailboxSourceBinding | undefined): binding is MailboxSourceBinding =>
  binding !== undefined
  && binding.sourceRevision === grant.sourceRevision
  && binding.ownerUserId === grant.ownerUserId
  && binding.providerAccountId === grant.providerAccountId

const liveGrants = async (
  prisma: PrismaClient,
  input: { credentialId: string; teamId: string; actor: NonNullable<ReturnType<typeof mailActorOf>>
    reach?: MailboxReach },
): Promise<GrantedMailbox[]> => {
  const grants = await prisma.agentAccessCredentialMailbox.findMany({
    orderBy: { createdAt: 'asc' },
    select: grantSelect,
    where: { credentialId: input.credentialId, teamId: input.teamId },
  })
  if (grants.length === 0) return []
  const selection = grants.flatMap(grant => {
    const id = sourceIdOf(grant)
    return id ? [{ id, source: grant.source }] : []
  })
  const live = new Map((await readableMailboxBindings(prisma, input.actor, selection, input.reach))
    .map((binding) => [`${binding.source}:${binding.accountId}`, binding]))
  return grants.flatMap((grant) => {
    const binding = live.get(`${grant.source}:${sourceIdOf(grant)}`)
    if (!bindsTo(grant, binding)) return []
    return [{
      accountId: binding.accountId,
      address: binding.address,
      ...(binding.canCompose !== undefined ? { canCompose: binding.canCompose } : {}),
      ...(binding.canSend !== undefined ? { canSend: binding.canSend } : {}),
      grantId: grant.id,
      label: binding.label,
      scope: binding.scope,
      source: binding.source,
      ...(binding.status !== undefined ? { status: binding.status } : {}),
    }]
  })
}

/** The credential's own teams: the approving one and those recorded beside it. */
const credentialReaches = (
  credential: { teamId: string | null; teams: { teamId: string }[] },
  teamId: string,
): boolean => credential.teamId === teamId || credential.teams.some((team) => team.teamId === teamId)

/** Every mailbox the person reads, each with an id that changes when the mailbox is reconnected. */
const everyReadableMailbox = async (
  prisma: PrismaClient, actor: NonNullable<ReturnType<typeof mailActorOf>>, holderId: string, reach: MailboxReach,
): Promise<GrantedMailbox[]> => (await readableMailboxBindings(prisma, actor, undefined, reach)).map(binding => {
  const grantId = createHash('sha256').update(JSON.stringify([
    holderId, actor.organizationId, actor.teamId, binding.source, binding.accountId,
    binding.sourceRevision, binding.ownerUserId, binding.providerAccountId,
  ])).digest('base64url')
  const { accountId, address, canCompose, canSend, label, scope, source, status } = binding
  return {
    accountId,
    address,
    ...(canCompose !== undefined ? { canCompose } : {}),
    ...(canSend !== undefined ? { canSend } : {}),
    grantId,
    label,
    scope,
    source,
    ...(status !== undefined ? { status } : {}),
  }
})

/**
 * The live mailboxes the calling program may read in the actor's selected
 * team. The actor is the admitted context of an MCP call, so it carries the
 * credential that authenticated it; anything else reads nothing.
 */
export const listGrantedMailboxes = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  inheritMailboxAccess = false,
  reach: MailboxReach = 'usable',
): Promise<GrantedMailbox[]> => {
  const credentialId = actor.actionContext.agentCredentialId
  const mailActor = mailActorOf(actor)
  if (!credentialId || !mailActor) return []
  const credential = await prisma.agentAccessCredential.findFirst({
    select: { allTeams: true, scopes: true, teamId: true, teams: { select: { teamId: true } } },
    where: {
      expiresAt: { gt: new Date() },
      id: credentialId,
      revokedAt: null,
      userId: mailActor.userId,
    },
  })
  if (!credential || (!credential.allTeams && !credentialReaches(credential, mailActor.teamId))) return []
  const explicit = hasAnyMailAccessScope(credential.scopes)
    ? await liveGrants(prisma, { actor: mailActor, credentialId, teamId: mailActor.teamId, reach }) : []
  if (!inheritMailboxAccess || !hasAnyMailAccessScope(credential.scopes)
    || actor.actor.actorType !== 'user' || !await isLiveCommsTeamMember(prisma, mailActor)) return explicit
  const selected = new Set(explicit.map(({ source, accountId }) => `${source}:${accountId}`))
  const inherited = (await everyReadableMailbox(prisma, mailActor, credentialId, reach))
    .filter(({ source, accountId }) => !selected.has(`${source}:${accountId}`))
  return [...explicit, ...inherited]
}

/** The mailboxes the person themselves can open in Mail, for their own Home Screen widgets. */
export const listPersonMailboxes = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, holderId: string, reach: MailboxReach = 'usable',
): Promise<GrantedMailbox[]> => {
  const mailActor = mailActorOf(actor)
  if (!mailActor || actor.actor.actorType !== 'user' || !await isLiveCommsTeamMember(prisma, mailActor)) return []
  return everyReadableMailbox(prisma, mailActor, holderId, reach)
}

/**
 * The owner's own view of one program's mailboxes in their current team, from
 * their browser session. Nobody else's session reads it — an organisation
 * administrator included — because the addresses are the owner's.
 */
export const listCredentialMailboxesForOwner = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  credentialId: string,
): Promise<Omit<GrantedMailbox, 'grantId'>[] | null> => {
  const mailActor = mailActorOf(actor)
  const credential = await prisma.agentAccessCredential.findFirst({
    select: { allTeams: true, expiresAt: true, revokedAt: true, scopes: true, teamId: true,
      teams: { select: { teamId: true } } },
    where: { id: credentialId, userId: actor.actor.actorId },
  })
  if (!credential) return null
  if (!mailActor || credential.revokedAt || credential.expiresAt.getTime() <= Date.now()
    || !hasAnyMailAccessScope(credential.scopes)
    || (!credential.allTeams && !credentialReaches(credential, mailActor.teamId))) return []
  return (await liveGrants(prisma, { actor: mailActor, credentialId, teamId: mailActor.teamId }))
    .map(({ accountId, address, label, scope, source }) => ({ accountId, address, label, scope, source }))
}

/**
 * Turn an approval's staged selections into the credential's grants, inside
 * the transaction that mints it. Only the teams the credential actually
 * reaches contribute, only with `mail_read` approved, and only while each
 * source still has the generation, owner and subject the person saw; a source
 * that moved in between is dropped, never re-bound.
 */
export const mintMailboxGrants = async (
  tx: Prisma.TransactionClient,
  input: { credentialId: string; requestId: string; scopes: readonly AgentAccessScope[]; teamIds: readonly string[] },
): Promise<number> => {
  if (!hasAnyMailAccessScope(input.scopes) || input.teamIds.length === 0) return 0
  const staged = await tx.agentAuthorizationMailbox.findMany({
    select: { ...grantSelect, teamId: true },
    where: { requestId: input.requestId, teamId: { in: [...input.teamIds] } },
  })
  if (staged.length === 0) return 0
  const mailboxIds = staged.flatMap((row) => (row.mailboxConnectionId ? [row.mailboxConnectionId] : []))
  const commsIds = staged.flatMap((row) => (row.commsConnectionId ? [row.commsConnectionId] : []))
  const [mailboxes, comms] = await Promise.all([
    mailboxIds.length === 0 ? [] : tx.mailboxConnection.findMany({
      select: { clientsOnly: true, id: true, ownerUserId: true, ownershipRevision: true, status: true, teamId: true },
      where: { id: { in: mailboxIds } },
    }),
    commsIds.length === 0 ? [] : tx.commsConnection.findMany({
      select: { authorizationRevision: true, id: true, ownerUserId: true, provider: true,
        providerAccountId: true, status: true, teamId: true },
      where: { id: { in: commsIds } },
    }),
  ])
  const mailboxRows = new Map(mailboxes.map((row) => [row.id, row]))
  const commsRows = new Map(comms.map((row) => [row.id, row]))
  const current = staged.filter((row) => {
    if (row.source === 'gmail' || row.source === 'microsoft') {
      const expectedProvider = row.source === 'gmail' ? 'google' : 'microsoft'
      const source = row.commsConnectionId ? commsRows.get(row.commsConnectionId) : undefined
      return source !== undefined && source.provider === expectedProvider && source.status === 'active'
        && source.teamId === row.teamId && source.authorizationRevision === row.sourceRevision
        && source.ownerUserId === row.ownerUserId
        && source.providerAccountId !== null && source.providerAccountId === row.providerAccountId
    }
    const source = row.mailboxConnectionId ? mailboxRows.get(row.mailboxConnectionId) : undefined
    return source !== undefined && source.status === 'active' && !source.clientsOnly
      && source.ownershipRevision === row.sourceRevision && source.ownerUserId === row.ownerUserId
      && (source.ownerUserId === null ? source.teamId === row.teamId : source.teamId === null)
  })
  if (current.length === 0) return 0
  const created = await tx.agentAccessCredentialMailbox.createMany({
    data: current.map((row) => ({
      credentialId: input.credentialId,
      teamId: row.teamId,
      source: row.source,
      commsConnectionId: row.commsConnectionId,
      mailboxConnectionId: row.mailboxConnectionId,
      ownerUserId: row.ownerUserId,
      providerAccountId: row.providerAccountId,
      sourceRevision: row.sourceRevision,
    })),
    skipDuplicates: true,
  })
  return created.count
}

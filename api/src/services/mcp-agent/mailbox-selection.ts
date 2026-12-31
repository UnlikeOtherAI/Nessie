import { createHmac, timingSafeEqual } from 'node:crypto'

import type { AgentMailboxSource, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf, isSelectedTeam } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listConnectedMailAccounts } from '@nessie/team-admin'
import { z } from 'zod'

/**
 * Which live mailboxes a person may select for a connected program, and the
 * proof that a selection names exactly the source they were shown.
 *
 * The readable set is the ordinary Mail reader's own answer for the person in
 * their selected team (`listConnectedMailAccounts`), narrowed to sources whose
 * identity can be pinned: Gmail needs Google's immutable subject, and an IMAP
 * mailbox its ownership revision. Clients-only mailboxes, other people's Gmail
 * and providers without a reader are never offered; their history stays with
 * the Clients tools (docs/plans/2026-11-23-mailbox-mcp.md).
 *
 * A selection token is signed over the person, team, typed source and the
 * source's owner, provider subject and generation. Approval re-resolves the
 * source live and accepts the token only while every one of those still
 * matches, so a transfer, reconnection or team switch between listing and
 * approval selects nothing.
 */

export type MailboxSourceKind = AgentMailboxSource

/** One readable source with the identity facts a grant is bound to. */
export type MailboxSourceBinding = {
  accountId: string
  address: string
  canCompose?: boolean
  canSend?: boolean
  label: string
  /** The private owner; null for a team-shared mailbox. */
  ownerUserId: string | null
  /** Provider's immutable subject; null for IMAP. */
  providerAccountId: string | null
  scope: 'personal' | 'shared'
  source: MailboxSourceKind
  /** `ownershipRevision` (IMAP) or `authorizationRevision` (Gmail / Microsoft 365). */
  sourceRevision: number
  status?: 'active' | 'needs_reauthorization' | 'disabled'
}

/** What the consent screen shows, plus the proof it hands back on approval. */
export type SelectableMailbox = Pick<MailboxSourceBinding, 'accountId' | 'address' | 'label' | 'scope' | 'source'> & {
  selectionToken: string
}

/** A verified selection, staged on a pending approval for one team. */
export type StagedMailboxSelection = MailboxSourceBinding & { teamId: string }

export class MailboxSelectionError extends Error {
  constructor(readonly code: 'MAILBOX_SELECTION_INVALID' | 'MAILBOX_SELECTION_TEAM_REQUIRED') {
    super(code === 'MAILBOX_SELECTION_TEAM_REQUIRED'
      ? 'Select mailboxes from a team.'
      : 'A selected mailbox is no longer available. Review the mailboxes and approve again.')
    this.name = 'MailboxSelectionError'
  }
}

/** Ten minutes, the approval request's own window. */
export const MAILBOX_SELECTION_TTL_MS = 10 * 60_000
/** More than any person's connected accounts in one team; bounds verification work. */
export const MAX_MAILBOX_SELECTIONS = 50

type MailActor = { organizationId: string; teamId: string; userId: string; uoaTeamRoles?: Record<string, string> }

/** The human reader's actor for this person in their selected team, or null without one. */
export const mailActorOf = (actor: AuthorizedActionContext): MailActor | null => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!isSelectedTeam(teamId)) return null
  return {
    organizationId: actor.tenant.organizationId,
    teamId,
    userId: actor.actor.actorId,
    ...(actor.actionContext.uoaTeamRoles ? { uoaTeamRoles: actor.actionContext.uoaTeamRoles } : {}),
  }
}

/**
 * `usable` mailboxes can be read and sent from now. `known` ones also include
 * an account that has to sign in again: nothing reaches its mail, but Nessie's
 * own record of what was sent from it is still this person's to ask about.
 */
export type MailboxReach = 'usable' | 'known'

/**
 * The live readable sources for this person in this team, each with the
 * identity a grant binds. Anything the reader lists but cannot be pinned is
 * left out rather than offered with a weaker binding.
 */
export const readableMailboxBindings = async (
  prisma: PrismaClient,
  actor: MailActor,
  selection?: { id: string; source: MailboxSourceKind }[],
  reach: MailboxReach = 'usable',
): Promise<MailboxSourceBinding[]> => {
  const signedOut = (status: string) => reach === 'known' && status === 'needs_reauthorization'
  const accounts = (await listConnectedMailAccounts(prisma, actor, selection))
    .filter((account) => (account.canRead && account.status === 'active') || signedOut(account.status))
  const commsIds = accounts
    .filter((account) => account.source === 'gmail' || account.source === 'microsoft')
    .map((account) => account.id)
  const mailboxIds = accounts.filter((account) => account.source === 'mailbox').map((account) => account.id)
  const [comms, mailboxes] = await Promise.all([
    commsIds.length === 0 ? [] : prisma.commsConnection.findMany({
      select: { authorizationRevision: true, id: true, ownerUserId: true, provider: true,
        providerAccountId: true, status: true, teamId: true },
      where: { id: { in: commsIds }, organizationId: actor.organizationId,
        provider: { in: ['google', 'microsoft'] } },
    }),
    mailboxIds.length === 0 ? [] : prisma.mailboxConnection.findMany({
      select: { clientsOnly: true, id: true, ownerUserId: true, ownershipRevision: true, status: true, teamId: true },
      where: { id: { in: mailboxIds }, organizationId: actor.organizationId },
    }),
  ])
  const commsRows = new Map(comms.map((row) => [row.id, row]))
  const mailboxRows = new Map(mailboxes.map((row) => [row.id, row]))

  return accounts.flatMap((account): MailboxSourceBinding[] => {
    if (account.source === 'gmail' || account.source === 'microsoft') {
      const expectedProvider = account.source === 'gmail' ? 'google' : 'microsoft'
      const row = commsRows.get(account.id)
      if (!row || row.provider !== expectedProvider || !row.providerAccountId
        || (row.status !== 'active' && !signedOut(row.status))
        || row.ownerUserId !== actor.userId || row.teamId !== actor.teamId) return []
      return [{ accountId: row.id, address: account.address, canCompose: account.canCompose,
        canSend: account.canSend, label: account.label, ownerUserId: row.ownerUserId,
        providerAccountId: row.providerAccountId, scope: 'personal', source: account.source,
        sourceRevision: row.authorizationRevision, status: account.status }]
    }
    const row = mailboxRows.get(account.id)
    if (!row || row.clientsOnly || (row.status !== 'active' && !signedOut(row.status))) return []
    const personal = row.ownerUserId === actor.userId && row.teamId === null
    const shared = row.ownerUserId === null && row.teamId === actor.teamId
    if (!personal && !shared) return []
    return [{ accountId: row.id, address: account.address, canCompose: account.canCompose,
      canSend: account.canSend, label: account.label, ownerUserId: row.ownerUserId,
      providerAccountId: null, scope: personal ? 'personal' : 'shared', source: 'mailbox',
      sourceRevision: row.ownershipRevision, status: account.status }]
  })
}

const TokenSchema = z.object({
  a: z.string().uuid(),
  e: z.number().int(),
  o: z.string().uuid(),
  p: z.string().nullable(),
  r: z.number().int(),
  s: z.enum(['gmail', 'mailbox', 'microsoft']),
  t: z.string().uuid(),
  u: z.string().uuid(),
  v: z.literal(1),
  w: z.string().uuid().nullable(),
}).strict()

/** A key used for nothing else, derived from the server secret. */
const tokenKey = (secret: string): Buffer =>
  createHmac('sha256', secret).update('nessie:mcp-mailbox-selection:v1').digest()

const sign = (secret: string, body: string): string =>
  createHmac('sha256', tokenKey(secret)).update(body).digest('base64url')

const issueToken = (secret: string, actor: MailActor, binding: MailboxSourceBinding, now: number): string => {
  const body = Buffer.from(JSON.stringify({
    a: binding.accountId, e: now + MAILBOX_SELECTION_TTL_MS, o: actor.organizationId,
    p: binding.providerAccountId, r: binding.sourceRevision, s: binding.source, t: actor.teamId,
    u: actor.userId, v: 1, w: binding.ownerUserId,
  })).toString('base64url')
  return `${body}.${sign(secret, body)}`
}

const readToken = (secret: string, token: string, now: number): z.infer<typeof TokenSchema> | null => {
  const [body, mac, extra] = token.split('.')
  if (!body || !mac || extra !== undefined) return null
  const expected = Buffer.from(sign(secret, body))
  const presented = Buffer.from(mac)
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) return null
  try {
    const parsed = TokenSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    return parsed.success && parsed.data.e > now ? parsed.data : null
  } catch {
    return null
  }
}

/** What the consent screen lists: the person's own readable sources in this team, with their proofs. */
export const listSelectableMailboxes = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  secret: string,
  now = Date.now(),
): Promise<SelectableMailbox[]> => {
  const actor = mailActorOf(actorContext)
  if (!actor) return []
  return (await readableMailboxBindings(prisma, actor)).map((binding) => ({
    accountId: binding.accountId,
    address: binding.address,
    label: binding.label,
    scope: binding.scope,
    selectionToken: issueToken(secret, actor, binding, now),
    source: binding.source,
  }))
}

/**
 * The selections a person approved, verified against the current session's
 * team and the sources as they are now. One stale, foreign, expired, duplicate
 * or tampered token refuses the whole set: approving fewer mailboxes than the
 * person saw would be a decision they did not make.
 */
export const verifyMailboxSelections = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  tokens: readonly string[],
  secret: string,
  now = Date.now(),
): Promise<StagedMailboxSelection[]> => {
  if (tokens.length === 0) return []
  if (tokens.length > MAX_MAILBOX_SELECTIONS) throw new MailboxSelectionError('MAILBOX_SELECTION_INVALID')
  const actor = mailActorOf(actorContext)
  if (!actor) throw new MailboxSelectionError('MAILBOX_SELECTION_TEAM_REQUIRED')

  const claims = tokens.map((token) => readToken(secret, token, now))
  const keys = new Set<string>()
  for (const claim of claims) {
    if (!claim || claim.u !== actor.userId || claim.o !== actor.organizationId || claim.t !== actor.teamId) {
      throw new MailboxSelectionError('MAILBOX_SELECTION_INVALID')
    }
    const key = `${claim.s}:${claim.a}`
    if (keys.has(key)) throw new MailboxSelectionError('MAILBOX_SELECTION_INVALID')
    keys.add(key)
  }

  const live = new Map((await readableMailboxBindings(prisma, actor))
    .map((binding) => [`${binding.source}:${binding.accountId}`, binding]))
  return claims.map((claim) => {
    const binding = live.get(`${claim!.s}:${claim!.a}`)
    if (!binding || binding.sourceRevision !== claim!.r || binding.ownerUserId !== claim!.w
      || binding.providerAccountId !== claim!.p) {
      throw new MailboxSelectionError('MAILBOX_SELECTION_INVALID')
    }
    return { ...binding, teamId: actor.teamId }
  })
}

/** The staging rows for one approval, as `createMany` data. */
export const mailboxGrantRows = (selections: readonly StagedMailboxSelection[]) =>
  selections.map((selection) => ({
    teamId: selection.teamId,
    source: selection.source,
    ...(selection.source === 'gmail' || selection.source === 'microsoft'
      ? { commsConnectionId: selection.accountId }
      : { mailboxConnectionId: selection.accountId }),
    ownerUserId: selection.ownerUserId,
    providerAccountId: selection.providerAccountId,
    sourceRevision: selection.sourceRevision,
  }))

export const stagedMailboxRows = (requestId: string, selections: readonly StagedMailboxSelection[]) =>
  mailboxGrantRows(selections).map(row => ({ ...row, requestId }))

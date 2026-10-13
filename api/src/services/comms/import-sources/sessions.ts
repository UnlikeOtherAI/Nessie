import type { CommsImportSourceSession as SessionRow, PrismaClient } from '@prisma/client'
import type { SecretResolver, SecretStore } from '@nessie/mcp-manage'
import { CommsImportSourceFailureSchema, type AuthorizedActionContext, type CommsImportSourceFailure,
  type CommsImportSourceProvider, type CommsImportSourceSession } from '@nessie/schemas'
import { z } from 'zod'

import { CustomerImportError } from '../customer-import/errors.js'

/**
 * A sign-in to Mailchimp or LinkedIn for one import
 * (docs/standards/comms-contact-lists.md → "Import sources"). The row is the
 * OAuth state, the outcome the waiting dialog reads, and the pointer to the
 * token, in that order of its life; the token itself lives in the encrypted
 * secret store and is erased when the read ends or the half hour is up. No
 * connection outlives the import, so there is nothing to keep healthy, list
 * among a person's accounts, or revoke.
 */
export const IMPORT_SOURCE_SESSION_TTL_MS = 30 * 60_000

/** What the session remembers about the account: what to call it and where its API lives. */
const AccountSchema = z.object({
  label: z.string().max(200).nullable(),
  dataCenter: z.string().max(16).nullable(),
}).strict()
export type ImportSourceAccount = z.infer<typeof AccountSchema>

export const importSourceAccount = (session: Pick<SessionRow, 'account'>): ImportSourceAccount => {
  const parsed = AccountSchema.safeParse(session.account)
  return parsed.success ? parsed.data : { label: null, dataCenter: null }
}

export const startImportSourceSession = (prisma: PrismaClient, input: {
  actor: AuthorizedActionContext; teamId: string; provider: CommsImportSourceProvider
  stateToken: string; redirectUri: string; now?: Date
}): Promise<SessionRow> => prisma.commsImportSourceSession.create({ data: {
  organizationId: input.actor.tenant.organizationId, teamId: input.teamId, userId: input.actor.actor.actorId,
  provider: input.provider, stateToken: input.stateToken, redirectUri: input.redirectUri,
  expiresAt: new Date((input.now ?? new Date()).getTime() + IMPORT_SOURCE_SESSION_TTL_MS),
} })

/**
 * The provider's redirect claims the session once: only the first unexpired
 * arrival at a pending session goes on to trade its code.
 */
export const claimImportSourceSession = async (
  prisma: PrismaClient, input: { stateToken: string; provider: CommsImportSourceProvider; now?: Date },
): Promise<SessionRow | null> => {
  const session = await prisma.commsImportSourceSession.findUnique({ where: { stateToken: input.stateToken } })
  if (!session || session.provider !== input.provider) return null
  const claimed = await prisma.commsImportSourceSession.updateMany({
    where: { id: session.id, status: 'pending', expiresAt: { gt: input.now ?? new Date() } },
    data: { status: 'exchanging' },
  })
  return claimed.count === 1 ? session : null
}

export const failImportSourceSession = (
  prisma: PrismaClient, id: string, failure: CommsImportSourceFailure,
): Promise<unknown> => prisma.commsImportSourceSession.update({
  where: { id }, data: { status: 'failed', failureCode: failure, credentialRef: null },
})

/** The token goes into the encrypted store; the row keeps only the reference to it. */
export const authorizeImportSourceSession = async (
  prisma: PrismaClient, secretStore: SecretStore, id: string,
  grant: { accessToken: string; account: ImportSourceAccount },
): Promise<void> => {
  const credentialRef = await secretStore.put({ accessToken: grant.accessToken })
  await prisma.commsImportSourceSession.update({
    where: { id }, data: { status: 'authorized', credentialRef, account: AccountSchema.parse(grant.account) },
  })
}

/** A session is its owner's, in the team they started it in; any other id answers as a missing one. */
export const loadOwnImportSourceSession = (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
): Promise<SessionRow | null> => {
  const { organizationId, teamId } = actor.tenant
  if (!teamId) return Promise.resolve(null)
  return prisma.commsImportSourceSession.findFirst({
    where: { id, organizationId, userId: actor.actor.actorId, teamId },
  })
}

export const importSourceSessionView = (session: SessionRow, now = new Date()): CommsImportSourceSession => {
  const live = session.status === 'pending' || session.status === 'exchanging' || session.status === 'authorized'
  const failure = CommsImportSourceFailureSchema.safeParse(session.failureCode)
  return {
    id: session.id,
    provider: session.provider as CommsImportSourceProvider,
    status: live && session.expiresAt <= now ? 'expired'
      : session.status === 'exchanging' ? 'pending'
        : session.status as CommsImportSourceSession['status'],
    failure: failure.success ? failure.data : null,
    account: importSourceAccount(session).label,
  }
}

const eraseSecret = async (prisma: PrismaClient, ref: string | null): Promise<void> => {
  if (ref) await prisma.mcpOAuthSecret.deleteMany({ where: { ref } })
}

/** The read is over: the token is erased and the session can authorize nothing more. */
export const closeImportSourceSession = async (prisma: PrismaClient, id: string): Promise<void> => {
  const session = await prisma.commsImportSourceSession.findUnique({ where: { id }, select: { credentialRef: true } })
  if (!session) return
  await prisma.commsImportSourceSession.updateMany({
    where: { id, status: { in: ['pending', 'exchanging', 'authorized'] } }, data: { status: 'closed', credentialRef: null },
  })
  await eraseSecret(prisma, session.credentialRef)
}

/**
 * The token of a session the person may still read through. Checked afresh
 * for every page, so a lapsed or closed sign-in stops a read where it stands.
 */
export const openImportSourceSession = async (deps: {
  prisma: PrismaClient; secretResolver: SecretResolver; now?: () => Date
}, actor: AuthorizedActionContext, input: {
  sessionId: string | null; provider: CommsImportSourceProvider; teamId: string
}): Promise<{ session: SessionRow; accessToken: string }> => {
  const refused = () => new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The sign-in has ended. Connect again.')
  const session = input.sessionId ? await loadOwnImportSourceSession(deps.prisma, actor, input.sessionId) : null
  if (!session || session.provider !== input.provider || session.teamId !== input.teamId
    || session.status !== 'authorized' || session.expiresAt <= (deps.now?.() ?? new Date()) || !session.credentialRef) {
    throw refused()
  }
  const accessToken = await deps.secretResolver.resolve(session.credentialRef)
  if (!accessToken) throw refused()
  return { session, accessToken }
}

/**
 * Erases the tokens of sessions past their half hour and removes rows a day
 * old. Runs under the maintenance sweep lock, one replica at a time.
 */
export const sweepExpiredImportSourceSessions = async (prisma: PrismaClient, now = new Date()): Promise<number> => {
  const lapsed = await prisma.commsImportSourceSession.findMany({
    where: { expiresAt: { lte: now }, credentialRef: { not: null } },
    select: { id: true, credentialRef: true }, take: 500,
  })
  for (const session of lapsed) {
    await prisma.commsImportSourceSession.updateMany({
      where: { id: session.id, credentialRef: session.credentialRef }, data: { status: 'expired', credentialRef: null },
    })
    await eraseSecret(prisma, session.credentialRef)
  }
  await prisma.commsImportSourceSession.deleteMany({
    where: { expiresAt: { lte: new Date(now.getTime() - 24 * 3600_000) } },
  })
  return lapsed.length
}

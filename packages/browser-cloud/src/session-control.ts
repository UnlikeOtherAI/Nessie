import { Prisma, type PrismaClient } from '@prisma/client'
import { hasBrowserCloudTeamAuthority } from './private-browser-home.js'
import { prepareUoaEntitlementRead, type PreparedUoaEntitlementRead, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { recordAgentBrowserLogin } from './agent-browser-access.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'
import { isPrivateBrowserHome, type PrivateBrowserHomeDatabase } from './private-browser-home.js'
import { selfConversationTeam } from './self-conversation.js'

/** The viewer heartbeat window. */
export const CONTROL_CLAIM_TTL_MS = 90_000

/** Whether a control claimant may still receive a human-driving capability. */
export const hasActiveSessionControlClaim = (
  input: { controlledByUserId: string | null; controlClaimedAt: Date | null },
  now: Date = new Date(),
): boolean =>
  input.controlledByUserId !== null
  && input.controlClaimedAt !== null
  && input.controlClaimedAt.getTime() > now.getTime() - CONTROL_CLAIM_TTL_MS

type ControlAuthorityDatabase = Pick<PrismaClient, 'channel' | 'cloudBrowserSession'>
  & PrivateBrowserHomeDatabase

/**
 * Human control is a sign-in boundary. An agent's browser takes keyboard or
 * pointer input only in the canonical private home of that agent and person;
 * its team sessions stay observable. A person's direct session — no agent, no
 * run — takes input only from the person who opened it, in their own
 * conversation with themselves (`selfConversationTeam`), when that
 * conversation's team is the request's and the session's; a sign-in there on
 * the team session still needs their "shared with the whole team"
 * confirmation (`recordAgentBrowserLogin`).
 */
export const userMayClaimCloudBrowserSessionControl = async (
  prisma: ControlAuthorityDatabase | Prisma.TransactionClient,
  input: {
    sessionId: string
    userId: string
    uoaIdentity?: UoaSessionIdentity
    preparedUoaRead?: PreparedUoaEntitlementRead | null
    entitlementDeps?: ResolveLiveEntitlementsDeps
    /** The request's selected team; a direct session of another team is nobody's to drive. */
    teamId?: string | null
  },
): Promise<boolean> => {
  const session = await prisma.cloudBrowserSession.findUnique({
    where: { id: input.sessionId },
    select: {
      agentId: true,
      organizationId: true,
      requestedByUserId: true,
      runId: true,
      threadId: true,
      browser: { select: { agentBrowser: { select: { teamId: true } } } },
    },
  })
  if (session === null) return false
  const store = session.browser.agentBrowser
  if (session.agentId === null) {
    if (session.runId !== null || session.requestedByUserId !== input.userId) return false
    const team = await selfConversationTeam(prisma, {
      organizationId: session.organizationId,
      threadId: session.threadId,
      userId: input.userId,
    })
    return team !== null
      && (input.teamId == null || input.teamId === team)
      && (store === null || store.teamId === team)
      && await hasBrowserCloudTeamAuthority(prisma, {
        organizationId: session.organizationId, teamId: team, userId: input.userId,
        ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
        ...(input.preparedUoaRead ? { preparedUoaRead: input.preparedUoaRead } : {}),
        ...(input.entitlementDeps ? { entitlementDeps: input.entitlementDeps } : {}),
      })
  }
  return isPrivateBrowserHome(prisma, {
    agentId: session.agentId,
    organizationId: session.organizationId,
    threadId: session.threadId,
    userId: input.userId,
    ...(input.teamId !== undefined ? { teamId: input.teamId } : store ? { teamId: store.teamId } : {}),
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    ...(input.preparedUoaRead ? { preparedUoaRead: input.preparedUoaRead } : {}),
    ...(input.entitlementDeps ? { entitlementDeps: input.entitlementDeps } : {}),
  })
}

/**
 * Serializes a single human or worker CDP operation with a control transfer,
 * per owner: each owner drives only its own tabs, so two owners of one browser
 * never wait on each other here. The caller must acquire CDP before this
 * bounded transaction; provider dials never hold the row lock. The callback
 * rechecks its own authority while the owner's row is locked.
 */
export const withCloudBrowserSessionControlLock = async <T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  input: { sessionId: string },
  drive: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SET LOCAL lock_timeout = '10s'`)
    const rows: Array<{ id: string }> = await tx.$queryRaw(Prisma.sql`
      SELECT id FROM cloud_browser_sessions WHERE id = ${input.sessionId}::uuid FOR UPDATE
    `)
    if (rows.length !== 1) {
      throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'The browser session is no longer available.')
    }
    return drive(tx)
  }, { maxWait: 10_000, timeout: 10_000 })

/**
 * Take the controls. The locked row prevents a hand-back or a worker gesture
 * crossing this claim.
 */
export const claimSessionControl = async (
  prisma: PrismaClient,
  input: {
    sessionId: string
    userId: string
    uoaIdentity?: UoaSessionIdentity
    entitlementDeps?: ResolveLiveEntitlementsDeps
    /** The request's selected team (`userMayClaimCloudBrowserSessionControl`). */
    teamId?: string | null
    /** The person confirmed a sign-in here is shared with the whole team. */
    sharedWithTeamConfirmed?: boolean
    now?: Date
  },
): Promise<boolean> => {
  const now = input.now ?? new Date()
  const staleBefore = new Date(now.getTime() - CONTROL_CLAIM_TTL_MS)
  const currentSession = await prisma.cloudBrowserSession.findUnique({
    where: { id: input.sessionId }, select: { organizationId: true },
  })
  if (!currentSession) return false
  const preparedUoaRead = input.uoaIdentity
    ? await prepareUoaEntitlementRead(prisma, {
      organizationId: currentSession.organizationId, userId: input.userId, uoaIdentity: input.uoaIdentity,
    }, input.entitlementDeps)
    : null
  return withCloudBrowserSessionControlLock(prisma, { sessionId: input.sessionId }, async (tx) => {
    if (!(await userMayClaimCloudBrowserSessionControl(tx, { ...input, preparedUoaRead }))) return false
    const claimed = await tx.cloudBrowserSession.updateMany({
      where: {
        id: input.sessionId,
        status: 'active',
        expiresAt: { gt: now },
        OR: [
          { controlledByUserId: null },
          { controlledByUserId: input.userId },
          { controlClaimedAt: { lt: staleBefore } },
        ],
      },
      data: { controlledByUserId: input.userId, controlClaimedAt: now },
    })
    if (claimed.count !== 1) return false
    const session = await tx.cloudBrowserSession.findUniqueOrThrow({
      where: { id: input.sessionId },
      select: { browserId: true, organizationId: true, browser: { select: { agentBrowserId: true } } },
    })
    // A person at the controls may sign in to anything. The flag is the
    // browser's, so every owner of it is marked at once: they share the jar.
    await tx.cloudBrowser.updateMany({
      where: { id: session.browserId, authenticated: false },
      data: { authenticated: true },
    })
    const agentBrowserId = session.browser.agentBrowserId
    if (agentBrowserId) {
      const existing = await tx.agentBrowserLogin.count({
        where: { agentBrowserId, userId: input.userId },
      })
      if (existing === 0) {
        await recordAgentBrowserLogin(tx, {
          agentBrowserId,
          organizationId: session.organizationId,
          serviceHint: 'May contain sign-ins entered while at the controls',
          sharedWithTeamConfirmed: input.sharedWithTeamConfirmed,
          userId: input.userId,
          ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
          preparedUoaRead,
          ...(input.entitlementDeps ? { entitlementDeps: input.entitlementDeps } : {}),
        })
      } else {
        // Taking the controls again is another chance to sign in: what a
        // sign-in card's Done reads (`lastSignedInAt`).
        await tx.agentBrowserLogin.updateMany({
          where: { agentBrowserId, userId: input.userId },
          data: { lastSignedInAt: now },
        })
      }
    }
    return true
  })
}

/** Only the holder may hand the browser back. */
type ControlReleaseDatabase = Pick<PrismaClient, 'cloudBrowserSession'> | PrismaClient

const releaseControl = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  input: { sessionId: string; userId: string },
): Promise<boolean> => {
  const released = await prisma.cloudBrowserSession.updateMany({
    where: { id: input.sessionId, controlledByUserId: input.userId },
    data: { controlledByUserId: null, controlClaimedAt: null },
  })
  return released.count === 1
}

export const releaseSessionControl = async (
  prisma: ControlReleaseDatabase,
  input: { sessionId: string; userId: string },
): Promise<boolean> =>
  '$transaction' in prisma
    ? withCloudBrowserSessionControlLock(prisma, { sessionId: input.sessionId }, (tx) =>
      releaseControl(tx, input))
    : releaseControl(prisma, input)

/** Counts abandoned claims without clearing the worker-side hold. */
export const expireStaleControlClaims = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  now: Date = new Date(),
): Promise<number> =>
  prisma.cloudBrowserSession.count({
    where: {
      controlledByUserId: { not: null },
      controlClaimedAt: { lt: new Date(now.getTime() - CONTROL_CLAIM_TTL_MS) },
    },
  })

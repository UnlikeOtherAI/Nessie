import type { PrismaClient } from '@prisma/client'

import { LOGIN_STATUS_SELECT } from './agent-browser-access.js'
import { cloudBrowserSettings, LIVE_SESSION_STATUSES } from './session-foundation.js'

export { openCloudBrowserSession, type OpenSessionInput, type OpenSessionResult } from './session-admission.js'

/**
 * Keep a resumed session alive while somebody is watching it.
 *
 * Called from the read that mints its live view, which the column polls only
 * while it is open — so closing the column is what lets the session lapse. The
 * extension never passes `startedAt + ttlMs`: a forgotten window keeps
 * polling, and without the cap it would keep paying.
 */
export const touchResumedSession = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  input: { sessionId: string; now?: Date },
): Promise<void> => {
  const settings = cloudBrowserSettings()
  const now = input.now ?? new Date()
  const row = await prisma.cloudBrowserSession.findFirst({
    where: { id: input.sessionId, runId: null, status: { in: [...LIVE_SESSION_STATUSES] } },
    select: { startedAt: true, expiresAt: true },
  })
  if (!row) return
  const cap = new Date(row.startedAt.getTime() + settings.ttlMs)
  const next = new Date(Math.min(now.getTime() + settings.resumeIdleMs, cap.getTime()))
  if (next.getTime() <= row.expiresAt.getTime()) return
  await prisma.cloudBrowserSession.updateMany({
    where: { id: input.sessionId, runId: null, status: { in: [...LIVE_SESSION_STATUSES] } },
    data: { expiresAt: next },
  })
}

export type LiveSessionRow = {
  id: string
  sessionKind: 'team' | 'personal' | 'private'
  browserbaseSessionId: string | null
  connectionId: string
  status: string
  expiresAt: Date
  controlledByUserId: string | null
  authenticated: boolean
  /** Read with `LOGIN_STATUS_SELECT`; judge it with `loginStatusOf`. */
  agentBrowser: {
    kind: 'team' | 'personal'
    teamId: string
    principalUserId: string | null
    logins: Array<{ teamShareConfirmedAt: Date | null }>
  } | null
}

/**
 * A run's live browsers, one at most of each kind; `kind` narrows to one. A
 * verb with no kind named acts only when exactly one is open.
 */
export const findLiveSessionsForRun = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  runId: string,
  kind?: 'team' | 'personal' | 'private' | null,
): Promise<LiveSessionRow[]> =>
  prisma.cloudBrowserSession.findMany({
    where: { runId, status: { in: [...LIVE_SESSION_STATUSES] }, ...(kind ? { sessionKind: kind } : {}) },
    orderBy: { startedAt: 'asc' },
    select: {
      id: true,
      sessionKind: true,
      browserbaseSessionId: true,
      connectionId: true,
      status: true,
      expiresAt: true,
      controlledByUserId: true,
      authenticated: true,
      agentBrowser: { select: { ...LOGIN_STATUS_SELECT, kind: true, teamId: true } },
    },
  })


/**
 * Mark a session as carrying a human's authenticated state. Monotone: it
 * never clears within a session, which is what makes the disclosure basis
 * safe to evaluate on every read rather than recomputed per page.
 */
export const markSessionAuthenticated = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'>,
  sessionId: string,
): Promise<void> => {
  await prisma.cloudBrowserSession.updateMany({
    where: { id: sessionId, authenticated: false },
    data: { authenticated: true },
  })
}

export {
  BLOCKING_SESSION_STATUSES,
  LIVE_SESSION_STATUSES,
  CLOUD_BROWSER_SETTING_KEY,
  cloudBrowserSettings,
  markConnectionNeedsAttention,
  resolveConnectionForRun,
  type CloudBrowserDeps,
  type ResolvedConnection,
} from './session-foundation.js'

export {
  reapExpiredCloudBrowserSessions,
  releaseCloudBrowserSession,
  releaseSessionsForRun,
} from './session-release.js'

export {
  claimSessionControl,
  CONTROL_CLAIM_TTL_MS,
  expireStaleControlClaims,
  hasActiveSessionControlClaim,
  releaseSessionControl,
  userMayClaimCloudBrowserSessionControl,
  withCloudBrowserSessionControlLock,
} from './session-control.js'

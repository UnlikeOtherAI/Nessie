import type { PrismaClient } from '@prisma/client'

import { BLOCKING_SESSION_STATUSES } from './session-foundation.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'

/**
 * What a login store's sign-ins permit.
 *
 * A team session's logins are shared team-wide only by their signer's
 * confirmation (`recordAgentBrowserLogin`). A team session holding a login
 * nobody confirmed for the team has no proof that the signer authorized every
 * agent of the team, so it stays quarantined — reset-only, its page material
 * shown to nobody — exactly as a legacy shared jar with a human login was.
 */
export type AgentBrowserLoginStatus = {
  kind: 'legacy_team_human' | 'personal' | 'team' | 'unsigned'
  permitsSensitiveUse: boolean
}

export const agentBrowserLoginStatus = (input: {
  loginCount: number
  principalUserId: string | null
  /**
   * Logins without a team-share confirmation. Absent counts every login as
   * unconfirmed, so a reader that forgot to ask fails closed.
   */
  unconfirmedLoginCount?: number
}): AgentBrowserLoginStatus => {
  if (input.loginCount === 0) return { kind: 'unsigned', permitsSensitiveUse: true }
  if (input.principalUserId === null) {
    return (input.unconfirmedLoginCount ?? input.loginCount) > 0
      ? { kind: 'legacy_team_human', permitsSensitiveUse: false }
      : { kind: 'team', permitsSensitiveUse: true }
  }
  return { kind: 'personal', permitsSensitiveUse: true }
}

/** What every login-status read selects, so none can miss the team confirmation. */
export const LOGIN_STATUS_SELECT = {
  principalUserId: true,
  logins: { select: { teamShareConfirmedAt: true } },
} as const

export const loginStatusOf = (row: {
  principalUserId: string | null
  logins: ReadonlyArray<{ teamShareConfirmedAt: Date | null }>
}): AgentBrowserLoginStatus => agentBrowserLoginStatus({
  loginCount: row.logins.length,
  principalUserId: row.principalUserId,
  unconfirmedLoginCount: row.logins.filter((login) => login.teamShareConfirmedAt === null).length,
})

type BrowserAccessDatabase = Pick<PrismaClient, 'agentBrowser' | 'agentBrowserLogin'>

export const loadAgentBrowserLoginStatus = async (
  prisma: BrowserAccessDatabase,
  agentBrowserId: string,
): Promise<AgentBrowserLoginStatus | null> => {
  const browser = await prisma.agentBrowser.findUnique({
    where: { id: agentBrowserId },
    select: LOGIN_STATUS_SELECT,
  })
  return browser && loginStatusOf(browser)
}

/**
 * A human sign-in enters a personal store only for its own person, and a team
 * session only when the signer confirms it will be usable by every agent in
 * the team — team membership alone is not that consent. The login records who
 * confirmed it (`userId`, the signer) and when.
 */
export const recordAgentBrowserLogin = async (
  prisma: BrowserAccessDatabase & Pick<PrismaClient, 'teamMember'>,
  input: {
    agentBrowserId: string
    organizationId: string
    serviceHint: string
    userId: string
    /** The signer's explicit "shared with the whole team" confirmation. */
    sharedWithTeamConfirmed?: boolean
  },
): Promise<void> => {
  const browser = await prisma.agentBrowser.findFirst({
    where: { id: input.agentBrowserId, organizationId: input.organizationId, status: 'active' },
    select: { kind: true, principalUserId: true, teamId: true },
  })
  if (!browser) {
    throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'This browser is no longer available.')
  }
  if (browser.kind === 'team') {
    if (input.sharedWithTeamConfirmed !== true) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.TEAM_SHARE_UNCONFIRMED,
        'A sign-in in the team browser is usable by every agent in the team. '
        + 'Confirm that it is shared with the whole team first.',
      )
    }
    const member = await prisma.teamMember.count({ where: { teamId: browser.teamId, userId: input.userId } })
    if (member === 0) {
      throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'This browser is no longer available.')
    }
    await prisma.agentBrowserLogin.create({
      data: {
        organizationId: input.organizationId,
        agentBrowserId: input.agentBrowserId,
        userId: input.userId,
        serviceHint: input.serviceHint.slice(0, 200),
        teamShareConfirmedAt: new Date(),
      },
    })
    return
  }
  if (browser.principalUserId !== input.userId) {
    throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'This private browser belongs to someone else.')
  }
  await prisma.agentBrowserLogin.create({
    data: {
      organizationId: input.organizationId,
      agentBrowserId: input.agentBrowserId,
      userId: input.userId,
      serviceHint: input.serviceHint.slice(0, 200),
    },
  })
}

/**
 * The viewer boundary for tabs, screenshots, live views, and resumes. A
 * quarantined team session exposes no page material, including to its
 * signer; reset remains a separate signer/admin recovery action. A team
 * session's confirmed logins were shared with the whole team by their signer,
 * so its page material is the team's — the caller has already proved the
 * viewer reaches it from inside that team.
 */
export const viewerMaySeeAgentBrowser = async (
  prisma: BrowserAccessDatabase,
  input: { agentBrowserId: string; viewerId: string },
): Promise<boolean> => {
  const browser = await prisma.agentBrowser.findUnique({
    where: { id: input.agentBrowserId },
    select: { principalUserId: true, logins: { select: { teamShareConfirmedAt: true, userId: true } } },
  })
  if (!browser) return false
  const status = loginStatusOf(browser)
  if (!status.permitsSensitiveUse) return false
  if (status.kind === 'unsigned' || status.kind === 'team') return true
  return browser.principalUserId === input.viewerId
    && browser.logins.some((login) => login.userId === input.viewerId)
}

/** Facts for the structural prompt block; quarantined services are never named. */
export const describeAgentBrowser = async (
  prisma: Pick<PrismaClient, 'agentBrowser' | 'cloudBrowserSession'>,
  input: { organizationId: string; agentId: string; principalUserId?: string | null },
): Promise<{ exists: boolean; inUse: boolean; loginStatus: AgentBrowserLoginStatus['kind']; services: string[] }> => {
  const browser = await prisma.agentBrowser.findFirst({
    where: {
      organizationId: input.organizationId,
      agentId: input.agentId,
      status: 'active',
      ...(input.principalUserId === undefined ? {} : { principalUserId: input.principalUserId }),
    },
    select: {
      id: true,
      principalUserId: true,
      logins: { select: { serviceHint: true, teamShareConfirmedAt: true }, take: 20 },
    },
  })
  if (!browser) return { exists: false, inUse: false, loginStatus: 'unsigned', services: [] }
  const live = await prisma.cloudBrowserSession.count({
    where: { agentBrowserId: browser.id, status: { in: [...BLOCKING_SESSION_STATUSES] } },
  })
  const status = loginStatusOf(browser)
  return {
    exists: true,
    inUse: live > 0,
    loginStatus: status.kind,
    services: status.permitsSensitiveUse ? [...new Set(browser.logins.map((row) => row.serviceHint))] : [],
  }
}

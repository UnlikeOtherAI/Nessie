import { Prisma, type PrismaClient } from '@prisma/client'
import { browserViewportOrDefault, type BrowserViewport } from '@nessie/schemas'

import { createBrowserbaseClient, type BrowserbaseClient } from './browserbase-client.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError, isCloudBrowserError } from './errors.js'
import { resolveConnectionForRun, type CloudBrowserDeps } from './session-lifecycle.js'

/**
 * The login stores a persistent browser opens on.
 *
 * Every store belongs to one team and is one of two kinds: the team session,
 * shared by every agent of the team, or one person's personal session in that
 * team, shared by that person's personal agents and the global agents in that
 * person's private conversation. Every agent keeps its own tabs. Which store a
 * call may open is `chooseBrowserSession`'s decision (`session-choice.ts`);
 * this module finds or creates the store it names. At most one live browser
 * rides a store at a time, so a second agent is told it is in use.
 */

/**
 * How long a hand-back stays a key.
 *
 * Long enough that a wake job queued behind an in-flight run still arrives to
 * a browser it may use, short enough that a job stuck in a backlog is not
 * still opening somebody's signed-in session an hour after they walked away.
 */
export const HANDBACK_GRACE_MS = 10 * 60 * 1000

export type AgentBrowserRow = {
  id: string
  kind: 'team' | 'personal'
  teamId: string
  connectionId: string
  browserbaseContextId: string
  /** The person whose state is in this jar; null for the team session. */
  principalUserId: string | null
  loginCount: number
  /** Logins without a team-share confirmation, for `agentBrowserLoginStatus`. */
  unconfirmedLoginCount: number
  /**
   * Set while a person's hand-back is still recent enough to act on. Null once
   * it has aged out, so a caller never has to know the rule.
   */
  handedBackByUserId: string | null
  /**
   * The window every session on this browser opens at. Resolved here rather
   * than carried as two nullable columns, because a browser nobody has sized
   * is not a browser with no size — it is one on the default, and a caller
   * handed `null` would have to invent that default itself.
   */
  viewport: BrowserViewport
}

/**
 * The two columns behind `AgentBrowserRow.viewport`, selected together
 * everywhere a row is read: the CHECK constraint keeps them both set or both
 * null, and reading one without the other cannot say which.
 */
const VIEWPORT_SELECT = { viewportWidth: true, viewportHeight: true } as const

const HANDBACK_SELECT = { handedBackAt: true, handedBackByUserId: true } as const

/**
 * Which store, inside one team: the team session when no person is named,
 * otherwise that person's personal session. Every lookup of a store composes
 * this, so none can reach a store of another team or another person.
 */
export const agentBrowserScope = (input: {
  teamId: string
  principalUserId: string | null
}): Prisma.AgentBrowserWhereInput =>
  input.principalUserId === null
    ? { teamId: input.teamId, kind: 'team', principalUserId: null }
    : { teamId: input.teamId, kind: 'personal', principalUserId: input.principalUserId }

const ROW_SELECT = {
  id: true,
  kind: true,
  teamId: true,
  connectionId: true,
  browserbaseContextId: true,
  principalUserId: true,
  ...VIEWPORT_SELECT,
  ...HANDBACK_SELECT,
  logins: { select: { teamShareConfirmedAt: true } },
} as const

const rowOf = (
  row: Prisma.AgentBrowserGetPayload<{ select: typeof ROW_SELECT }>,
  connection: { projectId: string | null; apiKeyRef: string },
): AgentBrowserRow & { connection: { projectId: string | null; apiKeyRef: string } } => ({
  id: row.id,
  kind: row.kind,
  teamId: row.teamId,
  connectionId: row.connectionId,
  browserbaseContextId: row.browserbaseContextId,
  principalUserId: row.principalUserId,
  loginCount: row.logins.length,
  unconfirmedLoginCount: row.logins.filter((login) => login.teamShareConfirmedAt === null).length,
  handedBackByUserId: handedBackByOf(row),
  viewport: viewportOf(row),
  connection: { projectId: connection.projectId, apiKeyRef: connection.apiKeyRef },
})

/** Null once the hand-back has aged out, so no caller has to know the rule. */
const handedBackByOf = (
  row: { handedBackAt: Date | null; handedBackByUserId: string | null },
  now: Date = new Date(),
): string | null =>
  row.handedBackByUserId !== null
    && row.handedBackAt !== null
    && now.getTime() - row.handedBackAt.getTime() <= HANDBACK_GRACE_MS
    ? row.handedBackByUserId
    : null

const viewportOf = (row: {
  viewportWidth: number | null
  viewportHeight: number | null
}): BrowserViewport =>
  browserViewportOrDefault({ width: row.viewportWidth, height: row.viewportHeight })

/**
 * Which connection may hold an agent's durable browser.
 *
 * Durable and throwaway browsers use the same scoped connection cascade.
 * A shared agent can use the target team's or organisation's account; a
 * private agent may also use its owner's account. Shared browser state must
 * never be created on an individual's account. Human sign-ins retain their
 * separate personal-account and private-home requirements.
 */
export const resolveDurableBrowserConnection = async (
  prisma: Pick<PrismaClient, 'cloudBrowserConnection' | 'scopedSetting'>,
  input: {
    organizationId: string
    teamId: string | null
    agentVisibility: 'team' | 'private'
    agentOwnerUserId: string | null
  },
): Promise<{ id: string; scope: 'organization' | 'team' | 'user'; projectId: string | null; apiKeyRef: string }> => {
  const connection = await resolveConnectionForRun(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    requestedByUserId: input.agentVisibility === 'private' ? input.agentOwnerUserId : null,
  })
  if (!connection) {
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
      input.agentVisibility === 'private'
        ? 'No active Browserbase connection is available for this work.'
        : 'No active team or company Browserbase connection is available for this work.',
    )
  }
  return connection
}

export const loadClientForConnection = async (
  deps: CloudBrowserDeps,
  connection: { projectId: string | null; apiKeyRef: string },
): Promise<BrowserbaseClient> => {
  const apiKey = await deps.resolveSecret(connection.apiKeyRef)
  if (!apiKey) {
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.AUTH_FAILED,
      'The stored Browserbase key could not be read. Reconnect the account.',
    )
  }
  const credentials = { apiKey, projectId: connection.projectId }
  return deps.clientFactory ? deps.clientFactory(credentials) : createBrowserbaseClient(credentials)
}

/**
 * Find or create a store.
 *
 * The remote context is created *before* the row, because a row pointing at a
 * context that was never created is a browser that can never open, while the
 * reverse is recoverable. If two runs race, the partial unique index picks one
 * winner and the loser's freshly created context is deleted immediately.
 *
 * If that delete fails, the context is genuinely orphaned: nothing points at
 * it, so no sweep can find it, and it holds login-capable state in somebody's
 * Browserbase account. That is logged loudly rather than swallowed — the
 * account holder can delete it from their dashboard — and it is the reason
 * the delete is attempted inline rather than deferred.
 */
export const ensureAgentBrowser = async (
  deps: CloudBrowserDeps,
  input: {
    organizationId: string
    /**
     * The team the store belongs to: the owning team of the work's channel
     * (`browserTeamForChannel`), never a team a request body named.
     */
    teamId: string
    /**
     * The team whose Browserbase account may hold a new store, when that is
     * not `teamId`'s. Null keeps team accounts out entirely — a personal
     * import must never select one.
     */
    connectionTeamId?: string | null
    /**
     * The person whose personal session this is, as `chooseBrowserSession`
     * decided; null is the team session.
     */
    principalUserId: string | null
  },
): Promise<AgentBrowserRow & { connection: { projectId: string | null; apiKeyRef: string } }> => {
  const { principalUserId } = input
  const connectionTeamId = input.connectionTeamId === undefined ? input.teamId : input.connectionTeamId
  const connection = await resolveDurableBrowserConnection(
    deps.prisma,
    principalUserId
      ? {
        organizationId: input.organizationId,
        teamId: connectionTeamId,
        agentVisibility: 'private',
        agentOwnerUserId: principalUserId,
      }
      // The team session is the team's, so it never lives on a person's account.
      : { organizationId: input.organizationId, teamId: connectionTeamId, agentVisibility: 'team', agentOwnerUserId: null },
  )
  const scope = agentBrowserScope({ teamId: input.teamId, principalUserId })

  const existing = await deps.prisma.agentBrowser.findFirst({
    where: { organizationId: input.organizationId, connectionId: connection.id, status: 'active', ...scope },
    select: ROW_SELECT,
  })
  if (existing) return rowOf(existing, connection)

  return deps.prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{
      apiKeyRef: string
      id: string
      projectId: string | null
    }>>(Prisma.sql`SELECT id, project_id AS "projectId", api_key_ref AS "apiKeyRef"
      FROM cloud_browser_connections
      WHERE id = ${connection.id}::uuid
        AND organization_id = ${input.organizationId}::uuid
        AND status = 'active'
      FOR UPDATE`)
    const activeConnection = locked[0]
    if (!activeConnection) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
        'This Browserbase connection was disconnected. Reconnect it before creating a saved browser.',
      )
    }
    const winner = await tx.agentBrowser.findFirst({
      where: { organizationId: input.organizationId, connectionId: activeConnection.id, status: 'active', ...scope },
      select: ROW_SELECT,
    })
    if (winner) return rowOf(winner, activeConnection)
    const client = await loadClientForConnection(deps, activeConnection)
    const context = await client.createContext()
    try {
      const created = await tx.agentBrowser.create({
        data: {
          organizationId: input.organizationId,
          teamId: input.teamId,
          kind: principalUserId === null ? 'team' : 'personal',
          connectionId: activeConnection.id,
          browserbaseContextId: context.id,
          principalUserId,
        },
        select: ROW_SELECT,
      })
      return rowOf(created, activeConnection)
    } catch (error) {
      await client.deleteContext(context.id).catch((cause: unknown) => {
        console.warn(
          '[browser-cloud] orphaned Browserbase context — delete it from the '
          + `Browserbase dashboard: ${context.id}`,
          cause,
        )
      })
      throw error
    }
  })
}

export { reconcileTombstonedAgentBrowsers, resetAgentBrowser } from './agent-browser-retirement.js'

export { resolveConnectionForRun, isCloudBrowserError }

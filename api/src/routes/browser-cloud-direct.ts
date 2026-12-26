import { requestRecord, routeParams } from '../lib/request-input.js'
import { isSelectedTeam } from '@nessie/db'
import { readMemberSupervision } from '@nessie/team-admin'
import { createUoaCloudBrowserBilling } from '@nessie/team-admin/uoa-billing'
import { createUoaAssuranceResolver } from '@nessie/runtime'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { CredentialStore } from '@nessie/dashboard'

import {
  agentBrowserScope,
  hasBrowserTeamMembership,
  isCloudBrowserError,
  listAgentBrowserTabs,
  loadAgentBrowserLoginStatus,
  resetAgentBrowser,
  resumeAgentBrowser,
  selfConversationTeam,
} from '@nessie/browser-cloud'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { isAdminActor } from '@nessie/schemas'
import { z } from 'zod'

import {
  DirectBrowserResponseSchema,
  ResumeAgentBrowserResponseSchema,
} from '../contracts/browser-cloud.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { browserTeamForThread } from './browser-cloud-access.js'
import type { BrowserSessionOperations } from './browser-cloud-session-operations.js'
import type { RouteDeps } from './types.js'

type SendCloudBrowserError = (reply: FastifyReply, error: unknown) => boolean

const DirectSessionSchema = z.enum(['personal', 'team', 'private'])
const ResumeDirectBodySchema = z.object({ session: DirectSessionSchema })
const ResetDirectBodySchema = z.object({ session: z.enum(['personal', 'team']) })

/**
 * A person's own use of the browser, with no agent involved
 * (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md, step 3).
 *
 * Home: the person's conversation with themselves — one per person per team,
 * under Direct messages. Doorway: that conversation's tool rail, Browser only.
 * Admitted on the person's own rights alone: their personal session, the team
 * session of their team, or a private session, in that conversation's team,
 * which must be the request's. Their tabs are their own (`TabOwner.userId`),
 * never an agent's, and until several can share one live browser they take
 * turns with the agents on a session's one browser.
 */
export const registerBrowserCloudDirectRoutes = (
  app: FastifyInstance,
  input: {
    deps: RouteDeps & { dashboardCredentials: CredentialStore }
    operations: BrowserSessionOperations
    secretResolver: ReturnType<typeof createMcpSecretResolver>
    sendCloudBrowserError: SendCloudBrowserError
  },
): void => {
  const { deps, operations, secretResolver, sendCloudBrowserError } = input
  const { prisma, encryptionKeyRing, requireActorContext, requireUserActor } = deps

  /**
   * The team a person's direct use is in, or null: the thread must be their
   * own conversation with themselves (`selfConversationTeam`, by its
   * participants, and no group that has shrunk to them alone) visible in the
   * request's team, both resolutions of its team
   * must name the request's (`browserTeamForThread`), and they must be a member
   * of that team.
   */
  const directTeam = async (
    actorContext: NonNullable<ReturnType<RouteDeps['requireActorContext']>>,
    threadId: string,
  ): Promise<string | null> => {
    if (!z.string().uuid().safeParse(threadId).success) return null
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const selectedTeamId = actorContext.tenant.teamId ?? null
    if (!selectedTeamId) return null
    if (
      actorContext.actor.actorType === 'user'
      && isSelectedTeam(selectedTeamId)
      && await readMemberSupervision(prisma, { organizationId, teamId: selectedTeamId, userId })
    ) return null
    const thread = await findThreadForUser(
      prisma, threadId, userId, organizationId, selectedTeamId, actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) return null
    const [teamId, selfTeam, member] = await Promise.all([
      browserTeamForThread(prisma, { channelId: thread.channel.id, organizationId, selectedTeamId }),
      selfConversationTeam(prisma, { organizationId, threadId, userId }),
      hasBrowserTeamMembership(prisma, { organizationId, teamId: selectedTeamId, userId,
        sourceActor: actorContext }),
    ])
    return teamId !== null && selfTeam === teamId && member ? teamId : null
  }

  const notFound = (reply: FastifyReply) => {
    sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    return reply
  }

  /** The active store of the chosen saved session, if it exists yet. */
  const findStore = (input: {
    organizationId: string
    session: 'personal' | 'team'
    teamId: string
    userId: string
  }) => prisma.agentBrowser.findFirst({
    where: {
      organizationId: input.organizationId,
      status: 'active',
      ...agentBrowserScope({
        teamId: input.teamId,
        principalUserId: input.session === 'personal' ? input.userId : null,
      }),
    },
    select: { id: true, principalUserId: true, logins: { select: { userId: true } } },
  })

  /**
   * The rule the agent page's reset uses: the person's own personal session,
   * or the team session for an organisation owner or admin or anyone who
   * signed it in.
   */
  const mayReset = (
    actorContext: NonNullable<ReturnType<RouteDeps['requireActorContext']>>,
    browser: { principalUserId: string | null; logins: Array<{ userId: string }> },
  ): boolean => {
    const userId = actorContext.actor.actorId
    return browser.principalUserId === userId
      || isAdminActor(actorContext)
      || browser.logins.some((login) => login.userId === userId)
  }

  /**
   * The resting face for the chosen session: the person's own tabs there, the
   * start page, and whether they may reset it. A private session keeps
   * nothing, so it has only the start page.
   */
  app.get('/api/v1/executors/threads/:threadId/browser/direct', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { threadId } = routeParams(request.params, 'threadId')
    const parsed = DirectSessionSchema.safeParse(requestRecord.parse(request.query).session)
    const session = parsed.success ? parsed.data : 'personal'
    const teamId = await directTeam(actorContext, threadId)
    if (!teamId) return notFound(reply)
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const startPage = await operations.homepageFor({
      organizationId, teamId, threadId, userId,
      uoaIdentity: actorContext.actionContext.uoaIdentity, sourceActor: actorContext,
    })
    const empty = { canReset: false, hasBrowser: false, quarantined: false, startPage, tabs: [] }
    if (session === 'private') return createApiResponse(DirectBrowserResponseSchema.parse(empty))
    const browser = await findStore({ organizationId, session, teamId, userId })
    if (!browser) return createApiResponse(DirectBrowserResponseSchema.parse(empty))
    const canReset = mayReset(actorContext, browser)
    const loginStatus = await loadAgentBrowserLoginStatus(prisma, browser.id)
    if (!loginStatus?.permitsSensitiveUse) {
      return createApiResponse(DirectBrowserResponseSchema.parse({
        ...empty, canReset, hasBrowser: true, quarantined: true,
      }))
    }
    const tabs = await listAgentBrowserTabs(prisma, {
      organizationId,
      agentBrowserId: browser.id,
      owner: { userId },
    })
    return createApiResponse(DirectBrowserResponseSchema.parse({
      ...empty, canReset, hasBrowser: true, tabs,
    }))
  })

  /**
   * Sign the chosen session out of everything and start it over. Per-site
   * removal does not exist, so this is how a sign-in saved here is removed.
   */
  app.post('/api/v1/executors/threads/:threadId/browser/direct/reset', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(ResetDirectBodySchema, request.body, reply)
    if (!body) return reply
    const { threadId } = routeParams(request.params, 'threadId')
    const teamId = await directTeam(actorContext, threadId)
    if (!teamId) return notFound(reply)
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const browser = await findStore({ organizationId, session: body.session, teamId, userId })
    if (!browser) {
      sendApiError(reply, 404, 'CLOUD_BROWSER_NO_BROWSER', 'This browser has not been opened yet.')
      return reply
    }
    if (!mayReset(actorContext, browser)) {
      sendApiError(
        reply,
        403,
        'FORBIDDEN',
        'Only an organisation owner or admin, or somebody who signed it in, can reset the team browser.',
      )
      return reply
    }
    try {
      await resetAgentBrowser(prisma, { agentBrowserId: browser.id, organizationId })
      return reply.code(204).send()
    } catch (error) {
      if (sendCloudBrowserError(reply, error)) return reply
      throw error
    }
  })

  /**
   * Open a live browser for the person on the chosen session, the way their
   * tabs there were left — or on the start page — on the idle TTL. A private
   * session has no store and saves nothing.
   */
  app.post('/api/v1/executors/threads/:threadId/browser/direct/resume', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const body = parseInput(ResumeDirectBodySchema, request.body, reply)
    if (!body) return reply
    const { threadId } = routeParams(request.params, 'threadId')
    const teamId = await directTeam(actorContext, threadId)
    if (!teamId) return notFound(reply)
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const principalUserId = body.session === 'personal' ? userId : null
    // One direct browser at a time per person here: the column shows one, and
    // a second would bill with nobody watching it.
    const open = await prisma.cloudBrowserSession.count({
      where: {
        organizationId,
        threadId,
        agentId: null,
        requestedByUserId: userId,
        status: { in: ['allocating', 'active', 'releasing'] },
        expiresAt: { gt: new Date() },
      },
    })
    if (open > 0) {
      sendApiError(
        reply,
        409,
        'CLOUD_BROWSER_SESSION_ALREADY_OPEN',
        'Your browser is already open here. Close it before opening another.',
      )
      return reply
    }
    if (body.session !== 'private') {
      const existing = await findStore({ organizationId, session: body.session, teamId, userId })
      const status = existing && await loadAgentBrowserLoginStatus(prisma, existing.id)
      if (status && !status.permitsSensitiveUse) {
        sendApiError(
          reply,
          409,
          'AGENT_BROWSER_QUARANTINED',
          'This team browser has a sign-in nobody confirmed for the whole team. Reset it before opening it.',
        )
        return reply
      }
    }
    try {
      const resumed = await resumeAgentBrowser(
        { prisma, resolveSecret: (ref) => secretResolver.resolve(ref), encryptionSecret: encryptionKeyRing,
          billing: createUoaCloudBrowserBilling(prisma, {
            assuranceResolver: createUoaAssuranceResolver(prisma, encryptionKeyRing),
          }) },
        {
          organizationId,
          billingPayer: actorContext.actionContext.uoaIdentity ? {
            userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity,
          } : undefined,
          agentId: null,
          privateSession: body.session === 'private',
          principalUserId,
          threadId,
          teamId,
          homepage: await operations.homepageFor({
            organizationId, teamId, threadId, userId,
      uoaIdentity: actorContext.actionContext.uoaIdentity, sourceActor: actorContext,
          }),
          userId,
        },
      )
      return createApiResponse(ResumeAgentBrowserResponseSchema.parse(resumed))
    } catch (error) {
      if (isCloudBrowserError(error) && error.code === 'CLOUD_BROWSER_SESSION_ALREADY_OPEN') {
        sendApiError(
          reply,
          409,
          error.code,
          // Agents in the same session no longer keep a person out: the person
          // joins their browser in tabs of their own. This is the moment it
          // starts or stops.
          'This browser is starting or stopping right now. Try again in a moment.',
        )
        return reply
      }
      if (sendCloudBrowserError(reply, error)) return reply
      throw error
    }
  })
}

import { isAdminActor } from '@nessie/schemas'

import type { FastifyInstance, FastifyReply } from 'fastify'
import type { CredentialStore } from '@nessie/dashboard'

import { loginStatusOf, resetAgentBrowser } from '@nessie/browser-cloud'

import { AgentBrowserResponseSchema, BrowserLoginListSchema } from '../contracts/browser-cloud.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { agentHasBrowserOpenGrant, browserScopeFor } from './browser-cloud-access.js'
import type { RouteDeps } from './types.js'

type SendCloudBrowserError = (reply: FastifyReply, error: unknown) => boolean

export const registerBrowserCloudAgentRoutes = (
  app: FastifyInstance,
  input: {
    deps: RouteDeps & { dashboardCredentials: CredentialStore }
    sendCloudBrowserError: SendCloudBrowserError
  },
): void => {
  const { deps, sendCloudBrowserError } = input
  const { prisma, requireActorContext, requireUserActor } = deps

/**
 * An agent's browser in the selected team: whether it exists, what it is
 * signed in to, and who signed it in. For an ordinary team agent that is the
 * team's team session. Readable by anyone entitled to see the agent, because
 * that audience is exactly who the logins are shared with.
 */
app.get('/api/agents/:agentId/browser', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply

  const { agentId } = request.params as { agentId: string }
  const organizationId = actorContext.tenant.organizationId
  const visible = await deps.isAgentAccessibleToActor(actorContext, agentId)
  if (!visible || !(await agentHasBrowserOpenGrant(prisma, { agentId, organizationId }))) {
    sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return reply
  }

  const browserScope = await browserScopeFor(prisma, {
    organizationId,
    agentId,
    viewerId: actorContext.actor.actorId,
    teamId: actorContext.tenant.teamId ?? null,
  })
  const browser = browserScope && await prisma.agentBrowser.findFirst({
    where: { organizationId, status: 'active', ...browserScope },
    select: {
      id: true,
      kind: true,
      principalUserId: true,
      createdAt: true,
      lastUsedAt: true,
      connection: { select: { scope: true, projectId: true } },
      logins: {
        select: {
          id: true,
          serviceHint: true,
          createdAt: true,
          userId: true,
          teamShareConfirmedAt: true,
          member: { select: { user: { select: { displayName: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  })
  if (!browser) {
    return createApiResponse(AgentBrowserResponseSchema.parse({ browser: null }))
  }
  const live = await prisma.cloudBrowserSession.count({
    where: {
      agentBrowserId: browser.id,
      status: { in: ['allocating', 'active', 'releasing'] },
    },
  })
  const loginStatus = loginStatusOf(browser)

  return createApiResponse(AgentBrowserResponseSchema.parse({
    browser: {
      id: browser.id,
      kind: browser.kind,
      connectionScope: browser.connection.scope,
      createdAt: browser.createdAt.toISOString(),
      lastUsedAt: browser.lastUsedAt?.toISOString() ?? null,
      inUse: live > 0,
      loginStatus: loginStatus.kind,
      // A quarantined team's prior sign-ins are not safe metadata. Only the
      // reset doorway remains available to its authorised steward or signer.
      logins: loginStatus.permitsSensitiveUse ? browser.logins.map((login) => ({
        id: login.id,
        serviceHint: login.serviceHint,
        createdAt: login.createdAt.toISOString(),
        signedInByUserId: login.userId,
        signedInByName: login.member?.user.displayName ?? null,
      })) : [],
    },
  }))
})

/**
 * Sign the agent out of everything and start its browser over.
 *
 * A personal store: open to the agent's steward, an owner, or anyone who
 * signed it in — their own revocation right. The team session: an
 * organisation owner or admin, or anyone who signed it in; per-site removal
 * does not exist, so removing a team login resets the whole team session.
 * Deliberately not every member, nor one agent's steward: wiping a team's
 * logins would otherwise be a one-click denial of service.
 */
app.post('/api/agents/:agentId/browser/reset', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (!requireUserActor(actorContext, reply)) return reply

  const { agentId } = request.params as { agentId: string }
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId

  const resetScope = await browserScopeFor(prisma, {
    organizationId,
    agentId,
    viewerId: actorContext.actor.actorId,
    teamId: actorContext.tenant.teamId ?? null,
  })
  const browser = resetScope && await prisma.agentBrowser.findFirst({
    where: { organizationId, status: 'active', ...resetScope },
    select: {
      id: true,
      agent: { select: { ownerUserId: true } },
      logins: { select: { userId: true } },
    },
  })
  if (!browser) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_NO_BROWSER', 'This agent has no browser.')
    return reply
  }

  const isOrganizationAdmin = isAdminActor(actorContext)
  // A team session names no agent, so no steward can reset it alone.
  const isSteward = browser.agent !== null && browser.agent.ownerUserId === userId
  const isSigner = browser.logins.some((login) => login.userId === userId)
  if (!isOrganizationAdmin && !isSteward && !isSigner) {
    sendApiError(
      reply,
      403,
      'FORBIDDEN',
      browser.agent === null
        ? 'Only an organisation owner or admin, or somebody who signed it in, can reset the team browser.'
        : 'Only this agent’s owner, a team owner, or somebody who signed it in can reset its browser.',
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
 * Every sign-in this person performed in personal stores, across agents — so
 * revoking "I signed that agent into my Google" never means hunting through
 * agents. A team-session login names no agent; nothing can make one yet.
 */
app.get('/api/browser-cloud/my-logins', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply

  const logins = await prisma.agentBrowserLogin.findMany({
    where: {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
      agentBrowser: { status: 'active', kind: 'personal' },
    },
    select: {
      id: true,
      serviceHint: true,
      createdAt: true,
      agentBrowser: { select: { agentId: true, agent: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  })

  return createApiResponse(BrowserLoginListSchema.parse({
    logins: logins.flatMap(({ agentBrowser, ...login }) => agentBrowser.agentId && agentBrowser.agent ? [{
      id: login.id,
      agentId: agentBrowser.agentId,
      agentName: agentBrowser.agent.name,
      serviceHint: login.serviceHint,
      createdAt: login.createdAt.toISOString(),
    }] : []),
  }))
})
}

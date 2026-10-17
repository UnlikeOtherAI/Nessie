import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { prepareUoaEntitlementRead, PreparedUoaReadExpired, UoaEntitlementAuthorizationError } from '@nessie/runtime'

import {
  captureUndrivenSessionTabs,
  claimSessionControl,
  hasBrowserCloudTeamAuthority,
  withCloudBrowserSessionControlLock,
  CLOUD_BROWSER_ERROR_CODES,
  isCloudBrowserError,
  CONTROL_CLAIM_TTL_MS,
  releaseSessionControl,
  touchResumedSession,
  viewerMaySeeAgentBrowser,
} from '@nessie/browser-cloud'

import {
  AgentBrowserViewportResponseSchema,
  CloudBrowserSessionViewportResponseSchema,
  BrowserHomeResponseSchema,
  BrowserSessionContinueResponseSchema,
  SetAgentBrowserViewportBodySchema,
  SetCloudBrowserSessionViewportBodySchema,
} from '../contracts/browser-cloud.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  agentHasBrowserOpenGrant,
  agentInThread,
  browserScopeFor,
  browserTeamForThread,
  loadViewableSession,
  mayDriveBrowserSession,
} from './browser-cloud-access.js'
import type { BrowserSessionOperations } from './browser-cloud-session-operations.js'
import type { RouteDeps } from './types.js'

export const registerBrowserCloudControlRoutes = (
  app: FastifyInstance,
  input: {
    deps: Pick<RouteDeps, 'prisma' | 'encryptionKeyRing' | 'requireActorContext' | 'requireUserActor' | 'uoaEntitlementDeps'>
    operations: BrowserSessionOperations
  },
): void => {
  const { deps, operations } = input
  const { prisma, encryptionKeyRing, requireActorContext, requireUserActor } = deps

/**
 * Take the controls, or renew a claim the viewer is still holding.
 *
 * The claim coordinates human and agent input after the private-home and
 * current-viewer checks above. The mediated canvas checks that lease again
 * before each gesture; holding it also makes the *agent* stand down, because
 * every browser verb is refused while it is held.
 */
app.post('/api/browser-sessions/:sessionId/control', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (!requireUserActor(actorContext, reply)) return reply

  const { sessionId } = request.params as { sessionId: string }
  const session = await loadViewableSession(prisma, {
    actorContext, sessionId, entitlementDeps: deps.uoaEntitlementDeps,
  })
  if (!session) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  if (!session.canControl) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  if (!(await agentHasBrowserOpenGrant(prisma, {
    agentId: session.agentId,
    organizationId: actorContext.tenant.organizationId,
  }))) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  // An ephemeral session has no durable browser audience. Its requester is
  // the sole person allowed to take the controls before a sign-in makes the
  // live view sensitive; otherwise a channel member could claim it while it
  // was still unauthenticated and inherit the resulting login.
  if (
    session.agentBrowserId === null
    && session.requestedByUserId !== actorContext.actor.actorId
  ) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }

  // A sign-in on the team session is usable by every agent of the team, so
  // the person's explicit confirmation rides the claim; without it the claim
  // is refused before any control is taken (`recordAgentBrowserLogin`).
  const body = (request.body ?? {}) as { sharedWithTeamConfirmed?: unknown }
  let claimed: boolean
  try {
    claimed = await claimSessionControl(prisma, {
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      entitlementDeps: deps.uoaEntitlementDeps,
      sessionId,
      sharedWithTeamConfirmed: body.sharedWithTeamConfirmed === true,
      teamId: actorContext.tenant.teamId ?? null,
      userId: actorContext.actor.actorId,
    })
  } catch (error) {
    if (error instanceof PreparedUoaReadExpired) throw new UoaEntitlementAuthorizationError('unavailable')
    if (isCloudBrowserError(error) && error.code === CLOUD_BROWSER_ERROR_CODES.TEAM_SHARE_UNCONFIRMED) {
      sendApiError(reply, 409, error.code, error.message)
      return reply
    }
    throw error
  }
  if (!claimed) {
    sendApiError(
      reply,
      409,
      'CLOUD_BROWSER_CONTROL_HELD',
      'Somebody else is at the controls of this browser.',
    )
    return reply
  }
  if (session.runId === null) {
    await touchResumedSession(prisma, { sessionId: session.id })
  }
  return createApiResponse({ controlling: true })
})

app.delete('/api/browser-sessions/:sessionId/control', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (!requireUserActor(actorContext, reply)) return reply

  const { sessionId } = request.params as { sessionId: string }
  if (!await loadViewableSession(prisma, {
    actorContext, sessionId, entitlementDeps: deps.uoaEntitlementDeps,
  })) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  // Only the holder may hand back, so a bystander cannot yank the controls
  // out from under somebody mid-sign-in.
  const released = await releaseSessionControl(prisma, {
    sessionId,
    userId: actorContext.actor.actorId,
  })
  // Handing back is "I'm done" on a resumed session — the person signed in
  // somewhere, or moved the browser on — so the last state is written now
  // rather than minutes later when the idle window closes it. A run's
  // session is left alone: its worker holds the socket and captures itself.
  const resumed = released
    ? await prisma.cloudBrowserSession.findFirst({
      where: {
        id: sessionId,
        organizationId: actorContext.tenant.organizationId,
        runId: null,
        status: 'active',
        browser: { agentBrowserId: { not: null } },
      },
      select: { id: true },
    })
    : null
  if (resumed) {
    await captureUndrivenSessionTabs(prisma, {
      sessionId,
      encryptionSecret: encryptionKeyRing,
    })
  }
  return reply.code(204).send()
})

/**
 * Resize one live session without changing a durable store's window: the
 * person's direct session.
 */
app.post('/api/browser-sessions/:sessionId/viewport', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (!requireUserActor(actorContext, reply)) return reply
  const viewport = parseInput(SetCloudBrowserSessionViewportBodySchema, request.body, reply)
  if (!viewport) return reply

  const { sessionId } = request.params as { sessionId: string }
  const session = await loadViewableSession(prisma, {
    actorContext, sessionId, entitlementDeps: deps.uoaEntitlementDeps,
  })
  if (!session || session.agentId !== null
    || !session.canControl || !session.controlLeaseActive
    || session.viewerMode !== 'controller') {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  // The window is the browser's, and other owners may be in it: it changes
  // only while this person holds the controls and is the browser's one owner.
  const preparedUoaRead = actorContext.actionContext.uoaIdentity
    ? await prepareUoaEntitlementRead(prisma, {
      organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    }, deps.uoaEntitlementDeps) : null
  const outcome = await withCloudBrowserSessionControlLock(prisma, { sessionId }, async (tx) => {
    if (!await mayDriveBrowserSession(tx, {
      actorContext, sessionId, preparedUoaRead, entitlementDeps: deps.uoaEntitlementDeps,
    })) return 'control' as const
    const now = new Date()
    const holding = await tx.cloudBrowserSession.count({
      where: {
        id: session.id,
        status: 'active',
        expiresAt: { gt: now },
        controlledByUserId: actorContext.actor.actorId,
        controlClaimedAt: { gt: new Date(now.getTime() - CONTROL_CLAIM_TTL_MS) },
      },
    })
    if (holding !== 1) return 'control' as const
    const changed = await tx.cloudBrowser.updateMany({
      where: {
        id: session.browserId,
        status: 'active',
        owners: { none: { id: { not: session.id }, status: { in: ['allocating', 'active', 'releasing'] } } },
      },
      data: { viewportHeight: viewport.height, viewportWidth: viewport.width },
    })
    return changed.count === 1 ? 'changed' as const : 'shared' as const
  })
  if (outcome === 'control') {
    sendApiError(reply, 409, 'CLOUD_BROWSER_CONTROL_HELD', 'Take control to change this browser size.')
    return reply
  }
  if (outcome === 'shared') {
    sendApiError(reply, 409, 'CLOUD_BROWSER_SHARED', 'Someone else is using this browser right now, so its size cannot change.')
    return reply
  }
  return createApiResponse(CloudBrowserSessionViewportResponseSchema.parse({ viewport }))
})

/**
 * The window the agent's browser opens in.
 *
 * Stored on the browser rather than on the person or the conversation,
 * because it is a property of the *work*: an agent that reads a dashboard
 * needs a wide page every time it opens one, whoever asked. That also makes
 * it per-person exactly where the browser already is — a system-managed
 * agent's browser is one row per principal, so sizing the Personal
 * Assistant's window sizes yours and nobody else's.
 *
 * Browserbase fixes a viewport when the session is created, so the stored
 * pair governs the next open. A session already on screen is resized too,
 * best effort: the override is a page-level one, and a provider that refuses
 * it must not lose the reader their setting.
 */
app.post('/api/threads/:threadId/agents/:agentId/browser/viewport', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (!requireUserActor(actorContext, reply)) return reply

  const { threadId, agentId } = request.params as { threadId: string; agentId: string }
  const organizationId = actorContext.tenant.organizationId
  const viewport = parseInput(SetAgentBrowserViewportBodySchema, request.body, reply)
  if (!viewport) return reply

  const reach = await agentInThread(prisma, {
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    threadId,
    agentId,
    userId: actorContext.actor.actorId,
  })
  const teamId = reach && await browserTeamForThread(prisma, {
    channelId: reach.channelId,
    organizationId,
    selectedTeamId: actorContext.tenant.teamId,
  })
  if (!reach || !teamId || !(await agentHasBrowserOpenGrant(prisma, { agentId, organizationId }))) {
    sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return reply
  }
  // The same scoping the tabs and the resume use, so a person can only size
  // the browser they can already open.
  const scope = await browserScopeFor(prisma, {
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    entitlementDeps: deps.uoaEntitlementDeps,
    organizationId,
    agentId,
    viewerId: actorContext.actor.actorId,
    teamId,
    channelId: reach.channelId,
    threadId,
  })
  const browser = scope && await prisma.agentBrowser.findFirst({
    where: { organizationId, status: 'active', ...scope.where },
    select: { id: true },
  })
  if (!browser) {
    sendApiError(
      reply,
      404,
      'CLOUD_BROWSER_NO_BROWSER',
      'This agent has no browser yet. Open one, then set its size.',
    )
    return reply
  }
  // A browser somebody signed into shows that person's pages at whatever
  // size it is set to, so changing it takes the audience that watching does.
  const allowed = await viewerMaySeeAgentBrowser(prisma, {
    agentBrowserId: browser.id,
    viewerId: actorContext.actor.actorId,
  })
  if (!allowed) {
    sendApiError(
      reply,
      403,
      'AGENT_BROWSER_SIGNED_IN_BY_OTHERS',
      'This browser is signed in by someone else, so only they can change it.',
    )
    return reply
  }

  // The session's viewport is the current browser's truth; the durable
  // browser pair is only its next-open default. Keep them together when this
  // person holds a fresh lease, otherwise a canvas frame would correctly
  // overwrite the picker with its stale session dimensions.
  const preparedUoaRead = actorContext.actionContext.uoaIdentity
    ? await prepareUoaEntitlementRead(prisma, {
      organizationId, userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity,
    }, deps.uoaEntitlementDeps) : null
  await prisma.$transaction(async (tx) => {
    if (!await hasBrowserCloudTeamAuthority(tx, {
      organizationId, teamId, userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity, preparedUoaRead,
      entitlementDeps: deps.uoaEntitlementDeps,
    })) throw new UoaEntitlementAuthorizationError('denied')
    await tx.agentBrowser.update({
      data: { viewportHeight: viewport.height, viewportWidth: viewport.width },
      where: { id: browser.id },
    })
    const now = new Date()
    // The live browser on this store follows when this person is at the
    // controls of it.
    await tx.cloudBrowser.updateMany({
      data: { viewportHeight: viewport.height, viewportWidth: viewport.width },
      where: {
        agentBrowserId: browser.id,
        organizationId,
        status: 'active',
        owners: {
          some: {
            controlClaimedAt: { gt: new Date(now.getTime() - CONTROL_CLAIM_TTL_MS) },
            controlledByUserId: actorContext.actor.actorId,
            expiresAt: { gt: now },
            status: 'active',
          },
        },
      },
    })
  })

  return createApiResponse(AgentBrowserViewportResponseSchema.parse({ viewport }))
})

/**
 * "I am still here."
 *
 * The one thing that extends a resumed session's idle window. It used to be
 * the column's own poll, which meant a browser left open renewed itself with
 * nobody in front of it — a person who walked away from an open session kept
 * a cloud browser billing until the hard TTL. The countdown in the panel asks
 * for this press a minute before the window closes; no press, and the reaper
 * takes it.
 *
 * Watching is enough to press it: presence is the point, and somebody who
 * can see the session is somebody who is there. `touchResumedSession` is
 * capped at `startedAt + ttlMs`, so pressing it forever cannot outlive the
 * hard limit.
 */
app.post('/api/browser-sessions/:sessionId/continue', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (!requireUserActor(actorContext, reply)) return reply

  const { sessionId } = request.params as { sessionId: string }
  const session = await loadViewableSession(prisma, {
    actorContext, sessionId, entitlementDeps: deps.uoaEntitlementDeps,
  })
  if (!session) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  if (!(await agentHasBrowserOpenGrant(prisma, {
    agentId: session.agentId,
    organizationId: actorContext.tenant.organizationId,
  }))) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  // `touchResumedSession` extends only a live session with no run, so a
  // press against a released one, or against a session an agent has since
  // adopted, changes nothing. Answering 200 with the row's unchanged expiry
  // is honest: the countdown reads it, sees no time was added, and stops
  // claiming otherwise.
  await touchResumedSession(prisma, { sessionId: session.id })
  // Read back rather than compute: the cap may have clamped the extension,
  // and the countdown must agree with the reaper, not with this route's
  // arithmetic.
  const extended = await prisma.cloudBrowserSession.findUnique({
    select: { expiresAt: true },
    where: { id: session.id },
  })
  return createApiResponse(BrowserSessionContinueResponseSchema.parse({
    expiresAt: (extended?.expiresAt ?? session.expiresAt).toISOString(),
  }))
})

/**
 * Resolve a browser home address.
 *
 * The address is resolved through the ordinary settings cascade — the
 * organisation's, then the team's, then the person's — so an install that
 * starts everywhere but Google says so once, at the level it means. Anything
 * unusable falls back to the default rather than failing the press, because
 * a home button that reports a configuration error is a home button nobody
 * presses again.
 *
 * The response is only a server-resolved setting. The live canvas is the
 * sole navigation transport, so it refreshes control and page authority at
 * its dispatch lock rather than this request driving an asynchronously
 * attached CDP target.
 */
app.post('/api/browser-sessions/:sessionId/home', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (!requireUserActor(actorContext, reply)) return reply

  const { sessionId } = request.params as { sessionId: string }
  const session = await loadViewableSession(prisma, {
    actorContext, sessionId, entitlementDeps: deps.uoaEntitlementDeps,
  })
  if (!session) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  if (!(await agentHasBrowserOpenGrant(prisma, {
    agentId: session.agentId,
    organizationId: actorContext.tenant.organizationId,
  }))) {
    sendApiError(reply, 404, 'CLOUD_BROWSER_SESSION_NOT_FOUND', 'Session not found')
    return reply
  }
  if (session.viewerMode !== 'controller') {
    sendApiError(
      reply,
      409,
      'CLOUD_BROWSER_NOT_DRIVING',
      'Take control of the browser before sending it home.',
    )
    return reply
  }

  const url = await operations.homepageFor({
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    threadId: session.threadId,
    userId: actorContext.actor.actorId,
  })
  return createApiResponse(BrowserHomeResponseSchema.parse({ url }))
})
}

import { routeParams } from '../lib/request-input.js'
import { readMemberSupervision } from '@nessie/team-admin'
import { createUoaCloudBrowserBilling } from '@nessie/team-admin/uoa-billing'
import { createUoaAssuranceResolver } from '@nessie/runtime'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { CredentialStore } from '@nessie/dashboard'

import {
  captureUndrivenSessionTabs,
  isCloudBrowserError,
  loadAgentBrowserLoginStatus,
  listAgentBrowserTabs,
  releaseCloudBrowserSession,
  resumeAgentBrowser,
  viewerMaySeeAgentBrowser,
} from '@nessie/browser-cloud'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { BROWSER_OPEN_TOOL_ID, agentHoldsExplicitBuiltin } from '@nessie/runtime'

import {
  AgentBrowserTabsResponseSchema,
  ResumeAgentBrowserResponseSchema,
} from '../contracts/browser-cloud.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { AgentCardResponseError, respondToAgentCard } from '../services/agent-card-response.js'
import { findSignInCardsForSession } from '../services/browser-login-card-selection.js'
import {
  agentHasBrowserOpenGrant,
  agentInThread,
  browserScopeFor,
  browserTeamForThread,
  loadViewableSession,
  originOf,
} from './browser-cloud-access.js'
import type { BrowserSessionOperations } from './browser-cloud-session-operations.js'
import type { RouteDeps } from './types.js'

type SendCloudBrowserError = (reply: FastifyReply, error: unknown) => boolean

export const registerBrowserCloudAgentSessionRoutes = (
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
 * The tabs this agent left in its session — the chat's Browser column when
 * nothing is live. Only the agent's own: in the team session another agent's
 * tabs are never listed here. Readable by whoever can read the conversation
 * the agent is in, which is the audience its browser already belongs to.
 */
app.get('/api/v1/executors/threads/:threadId/agents/:agentId/browser/tabs', async (request, reply) => {
  const actorContext = requireActorContext(request, reply)
  if (!actorContext) return reply
  if (
    actorContext.actor.actorType === 'user'
    && isSelectedTeam(actorContext.tenant.teamId)
    && await readMemberSupervision(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId,
      userId: actorContext.actor.actorId,
    })
  ) {
    sendApiError(reply, 403, 'SUPERVISED_MEMBER', "This is for the team's admins. Ask one of them to do it.")
    return reply
  }

  const { threadId, agentId } = routeParams(request.params, 'threadId', 'agentId')
  const organizationId = actorContext.tenant.organizationId
  const reach = await agentInThread(prisma, {
    uoaIdentity: actorContext.actionContext.uoaIdentity, sourceActor: actorContext,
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
  const startPage = await operations.homepageFor({
    uoaIdentity: actorContext.actionContext.uoaIdentity, sourceActor: actorContext,
    organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    threadId,
    userId: actorContext.actor.actorId,
  })
  const scope = await browserScopeFor(prisma, {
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
    return createApiResponse(AgentBrowserTabsResponseSchema.parse({
      hasBrowser: false, quarantined: false, startPage, tabs: [],
    }))
  }
  const loginStatus = await loadAgentBrowserLoginStatus(prisma, browser.id)
  if (!loginStatus?.permitsSensitiveUse) {
    return createApiResponse(AgentBrowserTabsResponseSchema.parse({
      hasBrowser: true, quarantined: true, startPage, tabs: [],
    }))
  }
  const tabs = await listAgentBrowserTabs(prisma, {
    organizationId,
    agentBrowserId: browser.id,
    owner: { agentId },
  })
  // A picture of a signed-in page is that person's material, exactly as the
  // live view of it is. Someone outside the audience still learns where the
  // browser is — the site, not the page — and never what it showed.
  const allowed = await viewerMaySeeAgentBrowser(prisma, {
    agentBrowserId: browser.id,
    viewerId: actorContext.actor.actorId,
  })
  const visible = allowed
    ? tabs
    : tabs.map((tab) => ({
      ...tab,
      url: originOf(tab.url),
      screenshotDataUrl: null,
    }))
  return createApiResponse(AgentBrowserTabsResponseSchema.parse({
    hasBrowser: true, quarantined: false, startPage, tabs: visible,
  }))
})

/**
 * Bring the agent's browser back, for a person, the way it was left.
 *
 * Bills the connection the agent's browser already lives on, never the
 * resumer's own; lives on the idle TTL and is extended while the column is
 * open. While it is up the agent's own `browser_open` is refused as "open in
 * another run", which is the one-live-session-per-browser rule doing its job.
 */
app.post(
  "/api/v1/executors/threads/:threadId/agents/:agentId/browser/resume",
  async (request, reply) => {
    const actorContext = requireActorContext(request, reply);
    if (!actorContext) return reply;
    if (!requireUserActor(actorContext, reply)) return reply;
    if (
      isSelectedTeam(actorContext.tenant.teamId)
      && await readMemberSupervision(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId: actorContext.tenant.teamId,
        userId: actorContext.actor.actorId,
      })
    ) {
      sendApiError(reply, 403, 'SUPERVISED_MEMBER', "This is for the team's admins. Ask one of them to do it.");
      return reply;
    }

    const { threadId, agentId } = routeParams(request.params, 'threadId', 'agentId');
    const organizationId = actorContext.tenant.organizationId;
    const reach = await agentInThread(prisma, {
      uoaIdentity: actorContext.actionContext.uoaIdentity, sourceActor: actorContext,
      organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      threadId,
      agentId,
      userId: actorContext.actor.actorId,
    });
    const teamId = reach && await browserTeamForThread(prisma, {
      channelId: reach.channelId,
      organizationId,
      selectedTeamId: actorContext.tenant.teamId,
    });
    if (!reach || !teamId) {
      sendApiError(reply, 404, "AGENT_NOT_FOUND", "Agent not found");
      return reply;
    }
    const agent = await prisma.agent.findFirst({
      where: { id: agentId, organizationId },
      select: { agentKind: true, visibility: true, ownerUserId: true, toolPolicy: true },
    });
    if (!agent) {
      sendApiError(reply, 404, "AGENT_NOT_FOUND", "Agent not found");
      return reply;
    }
    if (!agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID)) {
      sendApiError(reply, 404, 'AGENT_BROWSER_NOT_ENABLED', 'Browser access is not enabled for this agent.')
      return reply
    }
    // Picking the browser up is seeing everything it is signed in to, so it
    // takes the same audience as watching it. A browser nobody signed in is
    // anyone's to open.
    const resumeScope = await browserScopeFor(prisma, {
      organizationId,
      agentId,
      viewerId: actorContext.actor.actorId,
      teamId,
      channelId: reach.channelId,
      threadId,
    });
    if (!resumeScope) {
      sendApiError(reply, 404, "AGENT_NOT_FOUND", "Agent not found");
      return reply;
    }
    const existing =
      (await prisma.agentBrowser.findFirst({
        where: { organizationId, status: "active", ...resumeScope.where },
        select: { connection: { select: { scope: true, userId: true } }, id: true },
      }));
    if (existing) {
      const loginStatus = await loadAgentBrowserLoginStatus(prisma, existing.id)
      if (!loginStatus?.permitsSensitiveUse) {
        sendApiError(
          reply,
          409,
          'AGENT_BROWSER_QUARANTINED',
          'This team browser has a sign-in nobody confirmed for the whole team. Reset it before opening it.',
        )
        return reply
      }
      const allowed = await viewerMaySeeAgentBrowser(prisma, {
        agentBrowserId: existing.id,
        viewerId: actorContext.actor.actorId,
      });
      if (!allowed) {
        sendApiError(
          reply,
          403,
          "AGENT_BROWSER_SIGNED_IN_BY_OTHERS",
          "This browser is signed in by someone else, so only they can open it.",
        );
        return reply;
      }
    }

    try {
      const resumed = await resumeAgentBrowser(
        {
          prisma,
          resolveSecret: (ref) => secretResolver.resolve(ref),
          encryptionSecret: encryptionKeyRing,
          billing: createUoaCloudBrowserBilling(prisma, {
            assuranceResolver: createUoaAssuranceResolver(prisma, encryptionKeyRing),
          }),
        },
        {
          organizationId,
          billingPayer: actorContext.actionContext.uoaIdentity ? {
            userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity,
          } : undefined,
          agentId,
          principalUserId: resumeScope.principalUserId,
          threadId,
          teamId,
          // A browser with nothing to restore is one opening for the first
          // time; it lands on the home page in force for this person here
          // rather than on a blank page nobody can do anything with.
          homepage: await operations.homepageFor({
            uoaIdentity: actorContext.actionContext.uoaIdentity, sourceActor: actorContext,
            organizationId,
            teamId: selectedTeamIdOf(actorContext.tenant),
            threadId,
            userId: actorContext.actor.actorId,
          }),
          userId: actorContext.actor.actorId,
        },
      );
      return createApiResponse(
        ResumeAgentBrowserResponseSchema.parse(resumed),
      );
    } catch (error) {
      // The lifecycle's sentence for this is written for the model ("wait for
      // the run … open a throwaway browser"); a person gets their own.
      if (
        isCloudBrowserError(error) &&
        error.code === "CLOUD_BROWSER_SESSION_ALREADY_OPEN"
      ) {
        sendApiError(
          reply,
          409,
          error.code,
          "This agent is already using this browser, or it is starting or stopping. Try again in a moment.",
        );
        return reply;
      }
      if (
        isCloudBrowserError(error) &&
        (error.code === "CLOUD_BROWSER_NO_CONNECTION" ||
          error.code === "CLOUD_BROWSER_AUTH_FAILED")
      ) {
        sendApiError(reply, 409, error.code, error.message, undefined, {
          recovery: { message: "Ask a Nessie system superuser to check the shared browser account." },
        });
        return reply;
      }
      if (sendCloudBrowserError(reply, error)) return reply;
      throw error;
    }
  },
);

/**
 * "I'm done" on a resumed session: the last state is written and the
 * browser stops billing now, rather than when the idle window closes it.
 * Only for a session a person opened — a run's session is its run's to end.
 */
app.delete("/api/v1/executors/browser-sessions/:sessionId", async (request, reply) => {
  const actorContext = requireActorContext(request, reply);
  if (!actorContext) return reply;
  if (!requireUserActor(actorContext, reply)) return reply;

  const { sessionId } = routeParams(request.params, 'sessionId');
  const session = await loadViewableSession(prisma, { actorContext, sessionId });
  if (!session || session.runId !== null) {
    sendApiError(
      reply,
      404,
      "CLOUD_BROWSER_SESSION_NOT_FOUND",
      "Session not found",
    );
    return reply;
  }

  // A stale control claim is not this user's page to capture or close.
  if (session.viewerMode !== 'controller')
    return reply.code(204).send();
  // Capture while this user still owns the session, then close it. An
  // agent's session is never handed over here: waking the agent leaked a
  // billed browser and could resume it into a person's partial sign-in.
  await captureUndrivenSessionTabs(prisma, {
    sessionId,
    encryptionSecret: encryptionKeyRing,
  });
  await releaseCloudBrowserSession({
    prisma,
    encryptionSecret: encryptionKeyRing,
    resolveSecret: (ref) => secretResolver.resolve(ref),
  }, {
    releasedBy: 'viewer_done',
    sessionId,
    // The authenticated capture above ran while the controller still owned
    // the capability; repeating it during release would race the close.
    skipCapture: true,
  });
  // Done in the person's own browser also finishes the agent sign-in cards
  // that named this session: the login is saved, the browser is closed, and
  // each waiting run resumes through the same one-shot press as the card's
  // own Done (`assertBrowserSignInDone` checks both facts again).
  if (session.agentBrowserId) {
    const cards = await findSignInCardsForSession(prisma, {
      agentBrowserId: session.agentBrowserId,
      agentId: session.agentId,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    });
    for (const card of cards) {
      try {
        await respondToAgentCard(deps, { actionKey: "done", actorContext, card });
      } catch (error) {
        // The card's own Done won, or the person has not signed in yet; the
        // card stays where it is and says so when pressed.
        if (!(error instanceof AgentCardResponseError)) throw error;
      }
    }
  }
  return reply.code(204).send();
});

}

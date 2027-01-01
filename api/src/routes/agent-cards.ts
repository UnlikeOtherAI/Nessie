import { routeParams } from '../lib/request-input.js'
import { z } from 'zod'
import { registerChatCatalogRoutes } from './chat-catalogs.js'
import { findWaitingCard } from '../services/agent-card-waiting.js'
import { EmailMediaError } from '@nessie/team-admin/email-media'
import { sendEmailMediaError } from '../services/email-media.js'
import type { FastifyInstance } from "fastify";
import type { CredentialStore } from "@nessie/dashboard";
import { AgentCardRespondBodySchema } from "@nessie/schemas";
import { selectedTeamIdOf } from "@nessie/db";

import { createApiResponse, parseInput, sendApiError } from "../lib/api.js";
import { loadReadableCard, presentAgentCard } from "../services/agent-cards.js";
import {
  AgentCardResponseError,
  respondToAgentCard,
} from "../services/agent-card-response.js";
import { organizationPersonNames } from '../services/organization-person-names.js';
import { requireMailMutationRequest } from './connected-mail-route-context.js';
import type { RouteDeps } from "./types.js";

const waitingCardParams = z.object({ threadId: z.string().uuid() })
const waitingCardQuery = z.object({
  channelId: z.string().uuid(),
  rootMessageId: z.string().uuid().optional(),
})

/**
 * Reading and answering an agent chat card.
 *
 * The press is one transaction: claim the card, place any secret, write the
 * response message. Either all of it happened or none of it did, so a card can
 * never read "resolved" beside a credential that was not stored. Once it
 * commits, the press succeeded: the audit and realtime announcements after it
 * are best-effort, so a dropped publish answers 200, not a failed press.
 */
export const registerAgentCardRoutes = (
  app: FastifyInstance,
  deps: RouteDeps & { dashboardCredentials: CredentialStore },
): void => {
  const { prisma, requireActorContext } = deps;

  registerChatCatalogRoutes(app, requireActorContext)

  app.get('/api/v1/agents/threads/:threadId/waiting-card', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(waitingCardParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(waitingCardQuery, request.query, reply, 'query')
    if (!query) return reply
    const result = await findWaitingCard(prisma, {
      userId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
      teamId: selectedTeamIdOf(actor.tenant), sourceActor: actor, uoaIdentity: actor.actionContext.uoaIdentity,
    }, { ...params, ...query })
    if (!result) return sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    return createApiResponse(result)
  })

  app.get("/api/v1/agents/agent-cards/:cardId", async (request, reply) => {
    const actorContext = requireActorContext(request, reply);
    if (!actorContext) return reply;

    const { cardId } = routeParams(request.params, 'cardId');
    const card = await loadReadableCard(prisma, {
      sourceActor: actorContext,
      cardId,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    });
    if (!card) {
      sendApiError(reply, 404, "CARD_NOT_FOUND", "Card not found");
      return reply;
    }
    const presented = await presentAgentCard(
      prisma,
      card,
      actorContext.actor.actorId,
      organizationPersonNames(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant), uoaIdentity: actorContext.actionContext.uoaIdentity,
      }, deps.personDisplays),
    );
    if (!presented) {
      sendApiError(reply, 404, "CARD_NOT_FOUND", "Card not found");
      return reply;
    }
    return createApiResponse(presented);
  });

  app.post("/api/v1/agents/agent-cards/:cardId/respond", async (request, reply) => {
    const actorContext = requireActorContext(request, reply);
    if (!actorContext) return reply;
    const body = parseInput(AgentCardRespondBodySchema, request.body, reply);
    if (!body) return reply;
    const { cardId } = routeParams(request.params, 'cardId');
    const card = await loadReadableCard(prisma, {
      sourceActor: actorContext,
      cardId,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    });
    if (!card) {
      sendApiError(reply, 404, "CARD_NOT_FOUND", "Card not found");
      return reply;
    }
    if (card.mailCompose && body.actionKey === 'send' || card.clientsQuestionCard) {
      if (!deps.requireUserActor(actorContext, reply)
        || !requireMailMutationRequest(request, reply, deps)) return reply;
    }
    if (card.tregConsentKey) {
      if (!deps.requireUserActor(actorContext, reply)) return reply;
      if (actorContext.actionContext.agentCredentialId || actorContext.actionContext.agentId) {
        sendApiError(reply, 403, 'CARD_NOT_RESPONDENT', 'Only the person who requested this lookup can approve it.');
        return reply;
      }
    }
    // A Nessie Support report is the person's own, sent by them, never by a program acting for them.
    if (card.supportReport && !deps.requireUserActor(actorContext, reply)) return reply;
    if (card.clientsQuestionCard
      && (actorContext.actionContext.agentCredentialId || actorContext.actionContext.agentId)) {
      sendApiError(reply, 403, 'CLIENTS_QUESTION_UNAVAILABLE', 'A colleague must share this answer themselves.');
      return reply;
    }
    try {
      const result = await respondToAgentCard(
        { ...deps, dashboardCredentials: deps.dashboardCredentials },
        {
          actionKey: body.actionKey,
          actorContext,
          card,
          ownAnswers: body.ownAnswers,
          secrets: body.secrets,
          userAgent: request.headers['user-agent'],
          values: body.values,
        },
      );
      return createApiResponse(result);
    } catch (error) {
      if (error instanceof EmailMediaError) return sendEmailMediaError(reply, error)
      if (error instanceof AgentCardResponseError) {
        sendApiError(
          reply,
          error.httpStatus,
          error.code,
          error.message,
          error.fieldKeys?.[0],
          error.fieldKeys ? { fieldKeys: error.fieldKeys } : undefined,
        );
        return reply;
      }
      throw error;
    }
  });
};

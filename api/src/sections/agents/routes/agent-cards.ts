import type { FastifyInstance } from "fastify";
import { AgentCardRespondBodySchema } from "@nessie/schemas";
import { z } from "zod";

import {
  createApiResponse,
  parseRequest,
  sendApiError,
} from "../../../platform/http.js";
import type { AgentsSectionDeps } from "../deps.js";
import { loadReadableCard, presentAgentCard } from "../services/agent-cards.js";
import {
  AgentCardResponseError,
  respondToAgentCard,
} from "../services/agent-card-response.js";

const CardParamsSchema = z.object({ cardId: z.string().min(1) });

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
  deps: Pick<
    AgentsSectionDeps,
    | "browserCloudClientFactory"
    | "buildChannelRealtimeScopes"
    | "dashboardCredentials"
    | "encryptionKeyRing"
    | "mcpSecretStore"
    | "messageMemoryCaptureConfig"
    | "prisma"
    | "realtimeHub"
    | "requireActorContext"
  >,
): void => {
  const { prisma, requireActorContext } = deps;

  app.get("/cards/:cardId", async (request, reply) => {
    const actorContext = requireActorContext(request, reply);
    if (!actorContext) return reply;

    const parsed = parseRequest({ params: CardParamsSchema }, request, reply);
    if (!parsed) return reply;
    const { cardId } = parsed.params;
    const card = await loadReadableCard(prisma, {
      cardId,
      organizationId: actorContext.tenant.organizationId,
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
    );
    if (!presented) {
      sendApiError(reply, 404, "CARD_NOT_FOUND", "Card not found");
      return reply;
    }
    return createApiResponse(presented);
  });

  app.post("/cards/:cardId/respond", async (request, reply) => {
    const actorContext = requireActorContext(request, reply);
    if (!actorContext) return reply;
    const parsed = parseRequest(
      { body: AgentCardRespondBodySchema, params: CardParamsSchema },
      request,
      reply,
    );
    if (!parsed) return reply;
    const { body, params: { cardId } } = parsed;
    const card = await loadReadableCard(prisma, {
      cardId,
      organizationId: actorContext.tenant.organizationId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    });
    if (!card) {
      sendApiError(reply, 404, "CARD_NOT_FOUND", "Card not found");
      return reply;
    }
    try {
      const result = await respondToAgentCard(
        { ...deps, dashboardCredentials: deps.dashboardCredentials },
        {
          actionKey: body.actionKey,
          actorContext,
          card,
          handoverSessionId: body.handoverSessionId,
          secrets: body.secrets,
          values: body.values,
        },
      );
      return createApiResponse(result);
    } catch (error) {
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

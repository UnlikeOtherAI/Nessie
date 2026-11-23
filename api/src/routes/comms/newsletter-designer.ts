import { checkBudget } from '@nessie/runtime'
import { NewsletterDesignerChatRequestSchema } from '@nessie/schemas'
import { readNewsletterSettings } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { parseInput, sendApiError } from '../../lib/api.js'
import { buildStreamCorsHeaders } from '../../lib/server-context.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import { resolveDesignerModel } from '../../services/designer.js'
import { streamNewsletterDesignerChat } from '../../services/newsletter-designer.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'

/**
 * The newsletter designer's chat (docs/standards/newsletter.md → "Agents"):
 * a person in their selected Clients team asks for a change to the email on
 * their canvas, and the answer is streamed with the changes to make there.
 * It reads and writes no campaign: the request carries the email, and the
 * builder's own save keeps what the person accepts.
 */
export const registerCommsNewsletterDesignerRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    allowedCorsOrigins, config, ledgerIdentity, prisma, requireActorContext, requireUserActor, sharedModelClient,
    teamHostBaseDomain,
  } = deps

  app.post('/api/comms/newsletter/designer/chat', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const body = parseInput(NewsletterDesignerChatRequestSchema, request.body, reply)
    if (!body) return reply
    // Newsletters are a team's: somebody outside the selected Clients team has no email to design.
    const team = await resolveCommsConversationScope(prisma, actor)
    const teamId = team?.teamIds[0]
    if (!team || !teamId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return reply
    }
    if (!sharedModelClient) {
      sendApiError(reply, 500, 'MODEL_CLIENT_NOT_CONFIGURED', 'Model client not configured')
      return reply
    }

    // The model is called in-process, as the Agent Designer's sidebar calls it,
    // so the budget gate is consulted here: an interactive person's request.
    const budgetDecision = await checkBudget(
      prisma,
      {
        organizationId: actor.tenant.organizationId,
        projectId: actor.tenant.projectId,
        teamId: actor.tenant.teamId,
      },
      { isHuman: true },
    )
    if (budgetDecision.action === 'block') {
      sendApiError(reply, 402, 'BUDGET_EXCEEDED', budgetDecision.reason)
      return reply
    }

    // A design is made with the team's brand, as the store makes it: its trade, its pages, its own pictures.
    const { brand } = await readNewsletterSettings(prisma, {
      actorContext: actor, organizationId: team.organizationId, teamId, userId: team.actorUserId,
    })

    await streamNewsletterDesignerChat(
      reply,
      body,
      sharedModelClient,
      {
        actorContext: actor,
        ledgerIdentity,
        // The Agent Designer's model rule: one designer's brain behind both panels.
        model: resolveDesignerModel(sharedModelClient),
        modelProvider: config.model.provider,
        prisma,
        systemComponent: 'newsletter-designer',
      },
      buildStreamCorsHeaders({
        origin: request.headers.origin,
        allowedOrigins: allowedCorsOrigins,
        mode: config.mode,
        teamHostBaseDomain,
      }),
      brand,
    )
    return reply
  })
}

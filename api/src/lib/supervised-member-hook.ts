import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import { readMemberSupervision } from '@nessie/team-admin'

import { sendApiError } from './api.js'

/**
 * What a supervised member may not do (docs/standards/member-supervision.md):
 * hire, remove or edit agents; connect an app or an account; invite or remove
 * people; answer an approval card; see a saved secret's value; change
 * supervision or anybody's agent rules. Each is refused on the
 * server as a structural fact — which route is called, by whom, in which team
 * — never by reading what anybody wrote.
 *
 * The routes are listed here once, by the capability they belong to, as
 * Fastify route templates (`METHOD /path/:param`). A test holds every entry to
 * a route that is really registered, so a rename cannot silently reopen one.
 * Each of these is a person's own act in the admin; the assistant tools that
 * mirror them are withheld from a supervised member's runs by their category
 * in the worker (`supervised-run-confinement.ts`).
 */
export const SUPERVISED_MEMBER_REFUSED_ROUTES = {
  agents: [
    'POST /api/v1/agents',
    'POST /api/v1/agents/:agentId/clone',
    'PUT /api/v1/agents/:agentId',
    'DELETE /api/v1/agents/:agentId',
    'PATCH /api/v1/agents/:agentId/avatar',
    'POST /api/v1/agents/:agentId/avatar/generate',
    'PUT /api/v1/agents/:agentId/skills',
    'PUT /api/v1/agents/:agentId/memory',
    'PUT /api/v1/agents/:agentId/telephone-voice',
    'PUT /api/v1/agents/:agentId/specialists/:specialistId',
    'DELETE /api/v1/agents/:agentId/specialists/:specialistId',
    'POST /api/v1/agents/:agentId/specialists/templates/:key',
    'PUT /api/v1/agents/:id/model-funding',
    'PATCH /api/v1/integrations/mcp/tools/policy-targets/:agentId',
    'POST /api/v1/agents/recruits/:key/hire',
    'POST /api/v1/agents/agent-store/listings/:slug/install',
    'POST /api/v1/agents/agent-store/listings/:slug/remove',
  ],
  apps: [
    'POST /api/v1/integrations/apps/:slug/connect',
    'POST /api/v1/integrations/apps/custom',
    'POST /api/v1/integrations/mcp/instances',
    'POST /api/v1/integrations/mcp/instances/:instanceId/oauth/start',
    'PUT /api/v1/integrations/mcp/instances/:instanceId/credentials',
    'POST /api/v1/integrations/mcp/instances/:instanceId/secret',
    'POST /api/v1/integrations/mcp/library/import',
    'POST /api/v1/integrations/mcp/catalog',
    'POST /api/v1/integrations/mcp/agent-access/decide',
    'POST /api/v1/integrations/mcp/agent-access/authorization/decide',
    'POST /api/v1/integrations/mcp/agent-access/authorization/teams',
    'POST /api/v1/integrations/mcp/agent-access/authorization/finish',
    'POST /api/v1/integrations/mcp/agent-access/credentials/:credentialId/teams',
  ],
  accounts: [
    'POST /api/v1/comms/connections/:provider/start',
    'POST /api/v1/comms/mailbox-connections',
    'POST /api/v1/comms/mailbox-connections/discover',
    'POST /api/v1/comms/mailbox-connections/:id/adopt',
    'PATCH /api/v1/comms/mailbox-connections/:id',
    'DELETE /api/v1/comms/mailbox-connections/:id',
    'POST /api/v1/comms/mailbox-connections/:id/agent-access',
    'POST /api/v1/executors/browser-cloud/connections',
    'POST /api/v1/executors/browser-cookie-imports',
    'GET /api/v1/executors/threads/:threadId/browser/direct',
    'POST /api/v1/executors/threads/:threadId/browser/direct/resume',
    'POST /api/v1/executors/threads/:threadId/browser/direct/reset',
    'GET /api/v1/executors/threads/:threadId/agents/:agentId/browser/tabs',
    'POST /api/v1/executors/threads/:threadId/agents/:agentId/browser/resume',
    'GET /api/v1/executors/threads/:threadId/browser-sessions',
    'GET /api/v1/executors/browser-sessions/:sessionId',
    'GET /api/v1/executors/browser-sessions/:sessionId/screenshot',
    'GET /api/v1/executors/browser-sessions/:sessionId/canvas',
    'POST /api/v1/executors/browser-sessions/:sessionId/control',
    'DELETE /api/v1/executors/browser-sessions/:sessionId/control',
    'POST /api/v1/executors/browser-sessions/:sessionId/viewport',
    'POST /api/v1/executors/threads/:threadId/agents/:agentId/browser/viewport',
    'POST /api/v1/executors/browser-sessions/:sessionId/continue',
    'POST /api/v1/executors/browser-sessions/:sessionId/home',
    'DELETE /api/v1/executors/browser-sessions/:sessionId',
    'PUT /api/v1/identity/accounts/:accountId/agents/:agentId',
  ],
  people: [
    'POST /api/v1/identity/team/invitations',
    'POST /api/v1/identity/organization/member-invitations',
    'POST /api/v1/identity/teams/:teamId/members',
    'DELETE /api/v1/identity/team/members/:uoaSub',
    'POST /api/v1/identity/users',
    'POST /api/v1/identity/users/:userId/deactivate',
    'POST /api/v1/identity/users/:userId/reactivate',
  ],
  approvals: [
    'POST /api/v1/workflows/approvals/:approvalId/resolve',
  ],
  // Seeing a saved secret's value, and proving presence to do it
  // (docs/secret-management-spec.md → "Showing a secret").
  secrets: [
    'POST /api/v1/workflows/secrets/reveal-verification/challenge',
    'POST /api/v1/workflows/secrets/reveal-verification',
    'POST /api/v1/workflows/secrets/:reference/reveal',
  ],
  supervision: [
    'PATCH /api/v1/identity/team/section-access',
    'PUT /api/v1/identity/people/:userId/supervision',
    'POST /api/v1/identity/people/:userId/guidance',
    'PATCH /api/v1/identity/people/:userId/guidance/:lineId',
    'DELETE /api/v1/identity/people/:userId/guidance/:lineId',
    'POST /api/v1/identity/supervision/guidance',
    'PATCH /api/v1/identity/supervision/guidance/:lineId',
    'DELETE /api/v1/identity/supervision/guidance/:lineId',
    'PUT /api/v1/identity/people/:userId/agent-hours',
    'PUT /api/v1/identity/people/:userId/allowed-agents',
  ],
} as const satisfies Record<string, readonly string[]>

/**
 * An agent card is answered by pressing it, and most presses are a choice in
 * a conversation (a child answering a tutor's question). Two carry an action
 * of their own and are approvals in all but name, so a supervised member may
 * not press them: a button that runs a prepared tool call, and Send on a mail
 * draft.
 */
const CARD_RESPOND_ROUTE = 'POST /api/v1/agents/agent-cards/:cardId/respond'

const REFUSED = new Set<string>(Object.values(SUPERVISED_MEMBER_REFUSED_ROUTES).flat())

const routeKey = (request: FastifyRequest): string => `${request.method} ${request.routeOptions.url ?? ''}`

const specHasSecretInput = (spec: unknown): boolean => {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return false
  const blocks = (spec as { blocks?: unknown }).blocks
  if (!Array.isArray(blocks)) return false
  return blocks.some((block) =>
    block !== null && typeof block === 'object' && !Array.isArray(block)
    && (block as { type?: unknown }).type === 'secret')
}

const pressesAnAction = async (prisma: PrismaClient, request: FastifyRequest): Promise<boolean> => {
  const { cardId } = request.params as { cardId?: string }
  const actionKey = (request.body as { actionKey?: unknown } | undefined)?.actionKey
  if (!cardId || typeof actionKey !== 'string') return false
  const card = await prisma.agentCard.findUnique({
    where: { id: cardId },
    select: {
      browserLogin: true,
      clientsQuestionCard: true,
      executorAccessChangeId: true,
      executorWorkspacePromotionId: true,
      mailCompose: true,
      modelReplacement: true,
      portraitRequest: true,
      preparedActions: true,
      spec: true,
    },
  }).catch(() => null)
  if (!card) return false
  const prepared = card.preparedActions
  const isPrepared = prepared !== null && typeof prepared === 'object' && !Array.isArray(prepared)
    && Object.hasOwn(prepared, actionKey)
  return (
    isPrepared
    || (card.mailCompose !== null && actionKey === 'send')
    || card.portraitRequest !== null
    || card.modelReplacement !== null
    || card.executorAccessChangeId !== null
    || card.executorWorkspacePromotionId !== null
    || card.clientsQuestionCard === true
    || card.browserLogin !== null
    || specHasSecretInput(card.spec)
  )
}

/** Register after authentication, beside the billing hook. */
export const registerSupervisedMemberHook = (app: FastifyInstance, prisma: PrismaClient): void => {
  app.addHook('preHandler', async (request, reply) => {
    if (reply.sent) return
    const key = routeKey(request)
    const listed = REFUSED.has(key)
    if (!listed && key !== CARD_RESPOND_ROUTE) return
    const actor = request.actorContext
    if (!actor || actor.actor.actorType !== 'user') return
    const teamId = actor.tenant.teamId
    if (!isSelectedTeam(teamId)) return
    const supervised = await readMemberSupervision(prisma, {
      organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    })
    if (!supervised) return
    if (!listed && !await pressesAnAction(prisma, request)) return
    sendApiError(reply, 403, 'SUPERVISED_MEMBER',
      "This is for the team's admins. Ask one of them to do it.")
    // An async hook halts the route only by returning the reply it sent:
    // without it the handler ran too and answered a second time.
    return reply
  })
}

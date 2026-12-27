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
    'PUT /api/v1/agents/:id/model-funding',
    'POST /api/v1/agents/:agentId/core-documents/reconcile',
    'POST /api/v1/agents/:agentId/core-documents/restore',
    'POST /api/v1/agents/:agentId/memories/:revisionId/revisions',
    'POST /api/v1/agents/:agentId/memories/:revisionId/forget',
    'PUT /api/v1/agents/:agentId/memories/:revisionId/reliable',
    'PATCH /api/v1/integrations/mcp/tools/policy-targets/:agentId',
    'POST /api/v1/agents/recruits/:key/hire',
    'PUT /api/v1/agents/recruits/agents/:agentId/access/:access',
    'POST /api/v1/agents/agent-store/listings/:slug/install',
    'POST /api/v1/agents/agent-store/listings/:slug/remove',
  ],
  apps: [
    'POST /api/v1/integrations/apps/:slug/connect',
    'POST /api/v1/integrations/apps/custom',
    'POST /api/v1/integrations/agent-app-connection-requests/:id/begin',
    'POST /api/v1/integrations/app-connections/:id/reconnect',
    'POST /api/v1/integrations/app-connections/:id/client',
    'PUT /api/v1/integrations/app-connections/:id/audience',
    'POST /api/v1/integrations/app-connections/:id/toolset',
    'DELETE /api/v1/integrations/app-connections/:id',
    'POST /api/v1/integrations/mcp/instances',
    'POST /api/v1/integrations/mcp/instances/:instanceId/oauth/start',
    'PUT /api/v1/integrations/mcp/instances/:instanceId/credentials',
    'POST /api/v1/integrations/mcp/instances/:instanceId/secret',
    'DELETE /api/v1/integrations/mcp/instances/:instanceId',
    'POST /api/v1/integrations/mcp/library/import',
    'POST /api/v1/integrations/mcp/catalog',
    'PATCH /api/v1/integrations/mcp/catalog/:catalogEntryId',
    'PATCH /api/v1/integrations/mcp/catalog/:catalogEntryId/transport',
    'DELETE /api/v1/integrations/mcp/catalog/:catalogEntryId',
    'POST /api/v1/integrations/mcp/catalog/:catalogEntryId/publish',
    'POST /api/v1/integrations/mcp/agent-access/decide',
    'POST /api/v1/integrations/mcp/agent-access/authorization/decide',
  ],
  accounts: [
    'POST /api/v1/comms/connections/:provider/start',
    'POST /api/v1/comms/mailbox-connections',
    'POST /api/v1/comms/mailbox-connections/discover',
    'POST /api/v1/comms/mailbox-connections/:id/adopt',
    'PATCH /api/v1/comms/mailbox-connections/:id',
    'DELETE /api/v1/comms/mailbox-connections/:id',
    'POST /api/v1/comms/mailbox-connections/:id/agent-access',
    'PATCH /api/v1/comms/agents/:agentId/mailbox',
    'POST /api/v1/executors',
    'POST /api/v1/executors/:executorId/pairing-confirm',
    'POST /api/v1/executors/executor-access-changes',
    'POST /api/v1/executors/executor-access-changes/:accessChangeId/confirm',
    'POST /api/v1/executors/browser-cloud/connections',
    'POST /api/v1/executors/browser-cookie-imports',
    'POST /api/v1/inference/model-subscriptions',
    'POST /api/v1/inference/model-subscriptions/device/start',
    'POST /api/v1/inference/model-subscriptions/device/confirm',
    'DELETE /api/v1/inference/model-subscriptions/:id',
    'PUT /api/v1/identity/accounts/:accountId/agents/:agentId',
  ],
  people: [
    'POST /api/v1/identity/team/invitations',
    'POST /api/v1/identity/team/guest-invitations',
    'POST /api/v1/identity/organization/member-invitations',
    'POST /api/v1/identity/teams/:teamId/members',
    'PUT /api/v1/identity/team/members/:uoaSub/role',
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
 * Refused routes registered via template loops or `app.route({ method, url })`,
 * enforced identically to `SUPERVISED_MEMBER_REFUSED_ROUTES` at runtime.
 */
const DYNAMIC_REFUSED_ROUTES = new Set<string>([
  'POST /api/v1/integrations/agent-app-connection-requests/:id/client',
  'POST /api/v1/integrations/agent-app-connection-requests/:id/secret',
  'POST /api/v1/integrations/agent-app-connection-requests/:id/resume',
  'POST /api/v1/integrations/agent-app-connection-requests/:id/resource',
  'PUT /api/v1/identity/accounts/:accountId/mail-automation',
  'PATCH /api/v1/identity/accounts/:accountId/mail-automation',
])

/**
 * An agent card is answered by pressing it, and most presses are a choice in
 * a conversation (a child answering a tutor's question). Cards that run a
 * prepared tool call, send mail, store secrets, or perform privileged
 * configuration/account actions are approvals in all but name, so a supervised
 * member may not press them.
 */
const CARD_RESPOND_ROUTE = 'POST /api/v1/agents/agent-cards/:cardId/respond'

const REFUSED = new Set<string>([
  ...Object.values(SUPERVISED_MEMBER_REFUSED_ROUTES).flat(),
  ...DYNAMIC_REFUSED_ROUTES,
])

const routeKey = (request: FastifyRequest): string => `${request.method} ${request.routeOptions.url ?? ''}`

const pressesAnAction = async (prisma: PrismaClient, request: FastifyRequest): Promise<boolean> => {
  const { cardId } = request.params as { cardId?: string }
  const body = request.body as { actionKey?: unknown; secrets?: unknown } | undefined
  const actionKey = body?.actionKey
  if (!cardId || typeof actionKey !== 'string') return false
  if (body?.secrets && typeof body.secrets === 'object' && !Array.isArray(body.secrets)
    && Object.keys(body.secrets).length > 0) {
    return true
  }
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
    },
  }).catch(() => null)
  if (!card) return false
  const prepared = card.preparedActions
  const isPrepared = prepared !== null && typeof prepared === 'object' && !Array.isArray(prepared)
    && Object.hasOwn(prepared, actionKey)
  return isPrepared
    || (card.mailCompose !== null && actionKey === 'send')
    || card.portraitRequest != null
    || card.modelReplacement != null
    || card.executorAccessChangeId != null
    || card.executorWorkspacePromotionId != null
    // A flag, never null: only a card that is one counts.
    || card.clientsQuestionCard
    || card.browserLogin != null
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

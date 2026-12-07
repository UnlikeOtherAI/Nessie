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
    'POST /api/agents',
    'POST /api/agents/:agentId/clone',
    'PUT /api/agents/:agentId',
    'DELETE /api/agents/:agentId',
    'PATCH /api/agents/:agentId/avatar',
    'POST /api/agents/:agentId/avatar/generate',
    'PUT /api/agents/:agentId/skills',
    'PUT /api/agents/:agentId/memory',
    'PUT /api/agents/:agentId/telephone-voice',
    'PUT /api/agents/:agentId/specialists/:specialistId',
    'DELETE /api/agents/:agentId/specialists/:specialistId',
    'PATCH /api/mcp/tools/policy-targets/:agentId',
    'POST /api/recruits/:key/hire',
    'POST /api/agent-store/listings/:slug/install',
    'POST /api/agent-store/listings/:slug/remove',
  ],
  apps: [
    'POST /api/apps/:slug/connect',
    'POST /api/apps/custom',
    'POST /api/mcp/instances',
    'POST /api/mcp/instances/:instanceId/oauth/start',
    'PUT /api/mcp/instances/:instanceId/credentials',
    'POST /api/mcp/instances/:instanceId/secret',
    'POST /api/mcp/library/import',
    'POST /api/mcp/catalog',
  ],
  accounts: [
    'POST /api/comms/connections/:provider/start',
    'POST /api/mailbox-connections',
    'POST /api/mailbox-connections/discover',
    'POST /api/browser-cloud/connections',
    'POST /api/browser-cookie-imports',
    'PUT /api/accounts/:accountId/agents/:agentId',
  ],
  people: [
    'POST /api/team/invitations',
    'POST /api/organization/member-invitations',
    'POST /api/teams/:teamId/members',
    'DELETE /api/team/members/:uoaSub',
    'POST /api/users',
    'POST /api/users/:userId/deactivate',
    'POST /api/users/:userId/reactivate',
  ],
  approvals: [
    'POST /api/approvals/:approvalId/resolve',
  ],
  // Seeing a saved secret's value, and proving presence to do it
  // (docs/secret-management-spec.md → "Showing a secret").
  secrets: [
    'POST /api/secrets/reveal-verification/challenge',
    'POST /api/secrets/reveal-verification',
    'POST /api/secrets/:reference/reveal',
  ],
  supervision: [
    'PATCH /api/team/section-access',
    'PUT /api/people/:userId/supervision',
    'POST /api/people/:userId/guidance',
    'PATCH /api/people/:userId/guidance/:lineId',
    'DELETE /api/people/:userId/guidance/:lineId',
    'POST /api/supervision/guidance',
    'PATCH /api/supervision/guidance/:lineId',
    'DELETE /api/supervision/guidance/:lineId',
    'PUT /api/people/:userId/agent-hours',
    'PUT /api/people/:userId/allowed-agents',
  ],
} as const satisfies Record<string, readonly string[]>

/**
 * An agent card is answered by pressing it, and most presses are a choice in
 * a conversation (a child answering a tutor's question). Two carry an action
 * of their own and are approvals in all but name, so a supervised member may
 * not press them: a button that runs a prepared tool call, and Send on a mail
 * draft.
 */
const CARD_RESPOND_ROUTE = 'POST /api/agent-cards/:cardId/respond'

const REFUSED = new Set<string>(Object.values(SUPERVISED_MEMBER_REFUSED_ROUTES).flat())

const routeKey = (request: FastifyRequest): string => `${request.method} ${request.routeOptions.url ?? ''}`

const pressesAnAction = async (prisma: PrismaClient, request: FastifyRequest): Promise<boolean> => {
  const { cardId } = request.params as { cardId?: string }
  const actionKey = (request.body as { actionKey?: unknown } | undefined)?.actionKey
  if (!cardId || typeof actionKey !== 'string') return false
  const card = await prisma.agentCard.findUnique({
    where: { id: cardId }, select: { mailCompose: true, preparedActions: true },
  }).catch(() => null)
  if (!card) return false
  const prepared = card.preparedActions
  const isPrepared = prepared !== null && typeof prepared === 'object' && !Array.isArray(prepared)
    && Object.hasOwn(prepared, actionKey)
  return isPrepared || (card.mailCompose !== null && actionKey === 'send')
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

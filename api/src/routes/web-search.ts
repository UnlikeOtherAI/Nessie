import type { FastifyInstance, FastifyReply } from 'fastify'

import { checkBudget, WebSearchError } from '@nessie/runtime'
import { readWebSearchCard, WebSearchRequestSchema, type AuthorizedActionContext, type WebSearchRequest } from '@nessie/schemas'
import { findInvestigationSource } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { issueSearchPageReceipts, mayFetchSearchPage, searchPageBinding } from '../services/search-page-receipt.js'
import { isWebSearchConfigured, searchWebForPerson } from '../services/web-search.js'
import type { RouteDeps } from './types.js'

const authorizeCardPage = async (deps: RouteDeps, viewer: AuthorizedActionContext, request: WebSearchRequest,
  source: NonNullable<WebSearchRequest['source']>) => {
  const { actor, tenant, actionContext } = viewer
  if (!tenant.teamId || actor.actorType !== 'user') return null
  const thread = await findThreadForUser(deps.prisma, source.threadId, actor.actorId, tenant.organizationId,
    tenant.teamId, actionContext.uoaIdentity, actionContext.uoaTeamRoles, viewer)
  if (!thread) return null
  const location = { channelId: thread.channel.id, threadId: source.threadId, messageId: source.messageId }
  const message = await findInvestigationSource(deps.prisma, {
    ...location, organizationId: tenant.organizationId, teamId: tenant.teamId,
  })
  const posted = message?.role === 'assistant' && readWebSearchCard(message.metadata)
  if (!posted) return null
  const binding = searchPageBinding(viewer, location, posted)
  return mayFetchSearchPage(deps.authSecret, binding, posted, request) ? binding : null
}

/**
 * `POST /api/web-search` — the one door a *person* searches the web through.
 *
 * It exists because a search card is a place to search from: the agent posts
 * the page it fetched, and paging on from there is the reader's own request,
 * not a replay of the agent's. So the search runs under the reader's identity,
 * spends against their organisation's Ledger, and passes the same budget gate
 * an interactive model call passes — a click that costs money is still a cost.
 */
export const registerWebSearchRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { requireActorContext } = deps

  app.post<{ Querystring: { response?: string } }>('/api/web-search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = parseInput(WebSearchRequestSchema, request.body, reply)
    if (!body) return reply

    const { source, ...search } = body
    const binding = source && await authorizeCardPage(deps, actorContext, body, source)
    if (source && !binding) {
      sendApiError(reply, 409, 'EVIDENCE_UNAVAILABLE', 'This evidence is no longer available in this conversation.')
      return reply
    }

    const card = await readSearchPage(deps, actorContext, search, request.id, reply)
    if (!card) return reply
    const page = binding ? { ...card, pageReceipts: issueSearchPageReceipts(deps.authSecret, binding, card) } : card
    return reply.send(request.query.response === 'envelope' ? createApiResponse(page) : page)
  })
}

const readSearchPage = async (
  { ledgerIdentity, prisma }: Pick<RouteDeps, 'ledgerIdentity' | 'prisma'>, actorContext: AuthorizedActionContext,
  body: WebSearchRequest, requestId: string, reply: FastifyReply,
) => {
  if (!isWebSearchConfigured(ledgerIdentity)) {
    sendApiError(
      reply,
      503,
      'WEB_SEARCH_UNCONFIGURED',
      'Web search is not configured on this deployment.',
    )
    return null
  }

  const budgetDecision = await checkBudget(
    prisma,
    {
      organizationId: actorContext.tenant.organizationId,
      projectId: actorContext.tenant.projectId,
      teamId: actorContext.tenant.teamId,
    },
    { isHuman: true },
  )
  if (budgetDecision.action === 'block') {
    sendApiError(reply, 402, 'BUDGET_EXCEEDED', budgetDecision.reason)
    return null
  }

  try {
    const card = await searchWebForPerson({
      actorContext,
      ledgerIdentity: ledgerIdentity!,
      request: body,
      requestId,
    })
    return card
  } catch (error) {
    if (error instanceof WebSearchError) {
      sendApiError(reply, 502, 'WEB_SEARCH_FAILED', error.message)
      return null
    }
    throw error
  }
}

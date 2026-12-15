import type { FastifyReply } from 'fastify'
import { findInvestigationSource } from '@nessie/team-admin'
import { readMessageEmbedIds, readWebSearchCard, type AuthorizedActionContext, type InvestigationRecord, type InvestigationSelection, type PagedSearchEvidence } from '@nessie/schemas'
import { sendApiError } from '../lib/api.js'
import { searchPageBinding, searchResultReceiptStatus } from '../services/search-page-receipt.js'
import type { RouteDeps } from './types.js'

export class InvestigationRefused extends Error {}

export const admitInvestigation = async (deps: RouteDeps, actor: AuthorizedActionContext, input: {
  selection: InvestigationSelection; channelId: string; threadId: string
  rootMessageId?: string; pagedEvidence?: PagedSearchEvidence
}, reply: FastifyReply): Promise<InvestigationRecord> => {
  const { selection } = input
  const unavailable = (): never => {
    sendApiError(reply, 409, 'EVIDENCE_UNAVAILABLE', 'This evidence is no longer available in this conversation.')
    throw new InvestigationRefused()
  }
  if (!actor.tenant.teamId) return unavailable()
  const source = await findInvestigationSource(deps.prisma, {
    ...input, messageId: selection.messageId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
  })
  if (!source || input.rootMessageId !== (source.rootMessageId ?? source.id)) return unavailable()
  if (selection.kind === 'chart') {
    if (input.pagedEvidence) return unavailable()
    if (!readMessageEmbedIds(source.metadata).includes(selection.embedId)) return unavailable()
    const { readChartPeriod } = await import('@nessie/dashboard')
    const point = await readChartPeriod(deps.prisma, deps.fileService, { sourceActor: actor,
      channelId: input.channelId, selection })
    return point ? { selection } : unavailable()
  }
  const posted = source.role === 'assistant' ? readWebSearchCard(source.metadata) : null
  if (!posted) return unavailable()
  if (posted.query === selection.query && posted.page === selection.page) {
    if (input.pagedEvidence) return unavailable()
    return posted.results.some(result => result.url === selection.url) ? { selection } : unavailable()
  }
  const evidence = input.pagedEvidence
  if (!evidence) return unavailable()
  const binding = searchPageBinding(actor, { ...input, messageId: selection.messageId }, posted)
  const status = searchResultReceiptStatus(deps.authSecret, binding, selection, evidence)
  if (status === 'expired') {
    sendApiError(reply, 409, 'SEARCH_EVIDENCE_EXPIRED', 'Refresh the search and review the result before asking.')
    throw new InvestigationRefused()
  }
  return status === 'current' ? { selection, pagedResult: evidence.result } : unavailable()
}

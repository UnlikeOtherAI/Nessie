import type { FastifyReply } from 'fastify'
import { findInvestigationSource } from '@nessie/team-admin'
import { readMessageEmbedIds, readWebSearchCard, type AuthorizedActionContext, type InvestigationRecord, type InvestigationSelection } from '@nessie/schemas'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export class InvestigationRefused extends Error {}

export const admitInvestigation = async (deps: RouteDeps, actor: AuthorizedActionContext, input: {
  selection: InvestigationSelection; channelId: string; threadId: string; rootMessageId?: string; requestId: string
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
    if (!readMessageEmbedIds(source.metadata).includes(selection.embedId)) return unavailable()
    const { readChartPeriod } = await import('@nessie/dashboard')
    const point = await readChartPeriod(deps.prisma, deps.fileService, { sourceActor: actor,
      channelId: input.channelId, selection })
    return point ? { selection } : unavailable()
  }
  const posted = source.role === 'assistant' ? readWebSearchCard(source.metadata) : null
  if (!posted) return unavailable()
  if (posted.query === selection.query && posted.page === selection.page) {
    return posted.results.some(result => result.url === selection.url) ? { selection } : unavailable()
  }
  // Re-resolve a reader-paged result under the reader's own search budget.
  // A changed ranking is fine; a different URL is never substituted.
  const { readSearchPage } = await import('./web-search.js')
  const page = await readSearchPage(deps, actor, {
    query: selection.query, page: selection.page, count: posted.count,
  }, input.requestId, reply)
  if (!page) throw new InvestigationRefused()
  const result = page.results.find(row => row.url === selection.url)
  return result ? { selection, pagedResult: result } : unavailable()
}

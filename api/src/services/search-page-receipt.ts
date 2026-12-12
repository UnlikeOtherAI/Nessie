import { createHash, createHmac } from 'node:crypto'
import { verifyHmacSignature } from '@nessie/runtime'
import {
  searchReceiptExpiresAt, WEB_SEARCH_CARD_MAX_PAGE, type AuthorizedActionContext, type PagedSearchEvidence,
  type WebSearchCard, type WebSearchRequest,
} from '@nessie/schemas'

const domain = 'nessie.web-search.page.v1'
const receiptLifetimeMs = 15 * 60 * 1000
type Page = Pick<WebSearchCard, 'query' | 'page'>

// Both issuer and reader use the schema-parsed card from the live source message.
export const searchPageBinding = (actor: AuthorizedActionContext, source: {
  channelId: string; threadId: string; messageId: string
}, posted: WebSearchCard): string => createHash('sha256').update(JSON.stringify([
  actor.actor.actorId, actor.tenant.organizationId, actor.tenant.teamId,
  source.channelId, source.threadId, source.messageId, posted,
])).digest('base64url')

const destinations = (card: WebSearchCard): Page[] => [
  ...(card.page > 1 ? [{ query: card.query, page: card.page - 1 }] : []),
  ...(card.hasMore && card.page < WEB_SEARCH_CARD_MAX_PAGE ? [{ query: card.query, page: card.page + 1 }] : []),
  ...(card.related ?? []).map(query => ({ query, page: 1 })),
]

// The MAC covers the normalized provider row, including its URL and excerpt. The
// browser already has that row, so only expiry and signature need to be encoded.
const claims = (binding: string, page: Page, result?: PagedSearchEvidence['result']) =>
  [binding, page.query, page.page, result ?? 'navigate']

const issue = (secret: string, expiry: number, fields: ReturnType<typeof claims>): string => {
  const signature = createHmac('sha256', secret).update(domain + '\0')
    .update(JSON.stringify([expiry, ...fields])).digest('base64url')
  return expiry + '.' + signature
}

const receiptStatus = (secret: string, receipt: string, fields: ReturnType<typeof claims>) => {
  const expiry = searchReceiptExpiresAt(receipt)
  if (!verifyHmacSignature({
    secret, domain, encoding: 'base64url', signature: receipt.split('.')[1], payload: JSON.stringify([expiry, ...fields]),
  })) return 'invalid'
  return expiry <= Date.now() ? 'expired' : 'current'
}

export const mayFetchSearchPage = (
  secret: string, binding: string, posted: WebSearchCard, request: WebSearchRequest,
) => {
  if (request.count !== posted.count || !request.page) return false
  const page = { query: request.query, page: request.page }
  const refresh = request.source?.refreshEvidence
  // Repeat this exact search under live access and budget. The prior row
  // proves which page to fetch. Only the newly returned rows can accompany Ask.
  if (refresh) return receiptStatus(secret, refresh.receipt, claims(binding, page, refresh.result)) !== 'invalid'
  const token = request.source?.navigationReceipt
  if (token) return receiptStatus(secret, token, claims(binding, page)) === 'current'
  return destinations(posted).some(page => page.query === request.query && page.page === request.page)
}

export const issueSearchPageReceipts = (secret: string, binding: string, card: WebSearchCard) => {
  const expiry = Date.now() + receiptLifetimeMs
  return {
    results: card.results.map(result => issue(secret, expiry, claims(binding, card, result))),
    navigation: destinations(card).map(page => ({ ...page, receipt: issue(secret, expiry, claims(binding, page)) })),
  }
}

export const searchResultReceiptStatus = (secret: string, binding: string, page: Page & { url: string },
  evidence: PagedSearchEvidence) => page.url === evidence.result.url
  ? receiptStatus(secret, evidence.receipt, claims(binding, page, evidence.result)) : 'invalid'

import type { PrismaClient } from '@prisma/client'
import {
  AgentStoreAudienceFilterSchema,
  AgentStoreCategorySchema,
  type AgentListingSummary,
  type AgentStoreAudience,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { z } from 'zod'

import { AGENT_STORE_PAGE_LIMIT_MAX, listAgentListings } from './list.js'

/**
 * The store's catalogue read as an agent receives it: `agent_store_search`
 * in a run and the read-only search in the Head of HR's form chat both call
 * this, so the two faces answer from one read with one wording.
 */

export const AGENT_STORE_SEARCH_DEFAULT_LIMIT = 20
export const AGENT_STORE_SEARCH_TOOL_LIMIT_MAX = 50

export const AgentStoreSearchInputSchema = z.object({
  audience: AgentStoreAudienceFilterSchema.optional(),
  category: AgentStoreCategorySchema.optional(),
  limit: z.number().int().min(1).max(AGENT_STORE_SEARCH_TOOL_LIMIT_MAX).optional(),
  offset: z.number().int().min(0).max(1000).optional(),
  query: z.string().trim().max(200).optional(),
}).strict()
export type AgentStoreSearchInput = z.infer<typeof AgentStoreSearchInputSchema>

/** A name inside markdown link text: a bracket would end the text early. */
const linkText = (text: string): string => text.replace(/[[\]\\]/g, (character) => `\\${character}`)

/** The listing page a person opens to read and hire it; its last segment is the slug the tools take. */
export const agentStoreListingPath = (slug: string): string => `/admin/agent-store/${encodeURIComponent(slug)}`

export const formatAgentStoreListingLink = (listing: { name: string; slug: string }): string =>
  `[${linkText(listing.name)}](${agentStoreListingPath(listing.slug)})`

/** Who a listed agent is shared with and what stands behind it, in the store's own terms. */
export const describeListingTrust = (audience: AgentStoreAudience | null): string => {
  if (audience === 'global') return 'public, reviewed by Nessie staff'
  if (audience === 'organization') return 'shared in this organisation, checked automatically'
  if (audience === 'team') return 'shared in this team, checked automatically'
  return 'not listed'
}

const describeListing = (listing: AgentListingSummary): string => [
  `- ${formatAgentStoreListingLink(listing)}${listing.role ? ` — ${listing.role}` : ''}`,
  listing.summary ? `  ${listing.summary}` : null,
  `  slug: ${listing.slug} | category: ${listing.category} | ${describeListingTrust(listing.audience)}`
    + ` | works here already: ${listing.installedHere ? 'yes, as an agent you can see' : 'no'}`,
].filter((line): line is string => line !== null).join('\n')

const NOT_PROOF = 'An empty or short result for one phrase is not proof that nothing fits: try the job in '
  + 'other words, a category, or no query to see the shelves.'

/**
 * One bounded page. A category without a query pages on the server; a ranked
 * search (at most the store's top hundred) and the shelves page here, over
 * what the store returned.
 */
export const searchAgentStoreForConversation = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  input: AgentStoreSearchInput,
): Promise<{ listings: AgentListingSummary[]; text: string }> => {
  const limit = input.limit ?? AGENT_STORE_SEARCH_DEFAULT_LIMIT
  const offset = input.offset ?? 0
  const query = input.query?.trim() ?? ''
  const serverPaged = query.length === 0 && input.category !== undefined
  const response = await listAgentListings(prisma, actor, {
    audience: input.audience ?? 'all',
    ...(input.category ? { category: input.category } : {}),
    ...(query ? { query } : {}),
    ...(serverPaged ? { limit: Math.min(limit, AGENT_STORE_PAGE_LIMIT_MAX), offset } : {}),
  })
  const page = serverPaged ? response.listings : response.listings.slice(offset, offset + limit)
  const total = serverPaged
    ? response.categories.find((entry) => entry.category === input.category)?.count ?? page.length
    : response.listings.length
  const scope = [
    query ? `matching "${query}"` : input.category ? null : 'on the store’s shelves',
    input.category ? `in category ${input.category}` : null,
    input.audience && input.audience !== 'all' ? `audience ${input.audience}` : null,
  ].filter(Boolean).join(', ')
  const categories = response.categories.map((entry) => `${entry.category} ${entry.count}`).join(', ')
  const text = [
    page.length === 0
      ? `No Agent Store agent ${scope} that you may see here.`
      : `Agent Store agents ${scope}: ${offset + 1}–${offset + page.length} of ${total}.`,
    ...page.map(describeListing),
    offset + page.length < total ? `More: call again with offset ${offset + page.length}.` : null,
    categories ? `Categories with agents you may see: ${categories}.` : null,
    NOT_PROOF,
  ].filter((line): line is string => line !== null).join('\n')
  return { listings: page, text }
}

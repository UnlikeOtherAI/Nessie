import { z } from 'zod'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

// The first field explains what goes in query. Optional filters are
// operation-specific. Ledger validates this contract again before reserving.
const groups: [string, string[]][] = [
  ['keyword country language limit', ['google.keywords.ideas']],
  ['keywords country', ['google.keywords.trends']],
  ['keywords country language', ['google.keywords.volume']],
  ['target limit', ['web.backlinks.list', 'web.anchors.list']],
  ['target', ['web.backlinks.summary', 'web.url.metrics']],
  ['q country language limit', ['google.serp.organic', 'google.serp.news']],
  ['q limit', ['google.serp.scholar', 'web.search.news', 'web.search.publications', 'tiktok.search.videos']],
  ['q country language', ['google.serp.maps', 'google.serp.local', 'bing.serp.organic', 'yahoo.serp.organic']],
  ['place_id limit', ['google.maps.reviews']],
  ['company_domain', ['google.ads.transparency']],
  ['q country', ['meta-ads.library.search', 'amazon.search.products']],
  ['domain limit', ['companies.news', 'companies.jobs', 'companies.jobs.search']],
  ['domain', ['companies.similar', 'companies.enrich']],
  ['q country limit', ['companies.search']],
  ['q', ['youtube.search.videos', 'reddit.search.posts', 'x.search.posts', 'instagram.search.users', 'linkedin.search.posts']],
  ['channel_id', ['youtube.channel.videos', 'youtube.channel.profile']],
  ['video_id', ['youtube.video.detail', 'youtube.video.comments', 'tiktok.video.detail']],
  ['subreddit', ['reddit.subreddit.posts']],
  ['post_id', ['reddit.post.detail']],
  ['username', ['x.user.posts', 'x.user.profile', 'tiktok.user.profile', 'instagram.user.posts', 'instagram.user.profile']],
  ['hashtag', ['instagram.hashtag.posts']],
  ['linkedin_handle', ['linkedin.company.profile']],
  ['asin country', ['amazon.product.detail']],
  ['asin limit', ['amazon.product.reviews']],
  ['product limit', ['g2.product.reviews']],
]
const subjectByOperation = new Map(groups.flatMap(([fields, ids]) =>
  ids.map(id => [id, fields.split(' ')] as const)))
const operations = [...subjectByOperation.keys()]
const countryCode = z.string().regex(/^[a-z]{2}$/i)
export const TregLookupInput = z.object({
  operation: z.enum(operations as [string, ...string[]]),
  reason: z.string().trim().min(1).max(240),
  query: z.string().trim().min(1).max(256),
  country: countryCode.optional(),
  language: countryCode.optional(),
  limit: z.number().int().min(1).max(20).optional(),
}).strict().refine(input =>
  (['country', 'language', 'limit'] as const).every(field =>
    input[field] === undefined || subjectByOperation.get(input.operation)?.includes(field)),
  'Unsupported filter for this Treg operation.')

export const TREG_LOOKUP_TOOL: BuiltinToolDefinition = {
  id: 'treg_lookup',
  category: 'web',
  label: 'Treg',
  summary: 'Use Nessie credits for public SEO, company, product and social data.',
  description: 'One paid public lookup using Nessie credits. Choose the most relevant operation. Nessie asks permission before first use. '
    + 'Never send private information, credentials or account data. For a connected account use the separate Treg app. '
    + 'Pass one subject in query. Each group gives the subject, then allowed optional filters. '
    + groups.map(([fields, ids]) => fields + ' → ' + ids.join(', ')).join('. '),
  safe: false,
  requiresLiveRequester: true,
  requiresExplicitGrant: true,
  requiresPersonalAssistantGrant: true,
  inputSchema: TregLookupInput,
  parameters: {
    type: 'object',
    properties: {
      operation: { type: 'string', enum: operations },
      reason: { type: 'string', minLength: 1, maxLength: 240, description: 'Tell the person in their language why this specific service fits their request. One sentence, without prices, links or instructions.' },
      query: { type: 'string', minLength: 1, maxLength: 256, description: 'One keyword, search term, domain, handle or public ID as specified for the operation.' },
      country: { type: 'string', description: 'Two-letter country code.' },
      language: { type: 'string', description: 'Two-letter language code.' },
      limit: { type: 'integer', minimum: 1, maximum: 20 },
    },
    required: ['operation', 'query', 'reason'],
  },
}

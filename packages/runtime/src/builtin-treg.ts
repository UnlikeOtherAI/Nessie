import { z } from 'zod'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

type Filter = 'country' | 'language' | 'limit'
type Lookup = [operation: string, label: string, summary: string, subject: string, ...filters: Filter[]]

// Each public operation has its own policy key. The provider operation is
// resolved from that key, never from a tool argument or a connected account.
const lookups: Lookup[] = [
  ['google.keywords.ideas', 'Google keyword ideas', 'Find related keywords for a seed phrase', 'Seed keyword or phrase', 'country', 'language', 'limit'],
  ['google.keywords.trends', 'Google search trends', 'Check how interest in a keyword changes over time', 'One keyword or phrase', 'country'],
  ['google.keywords.volume', 'Google keyword volume', 'Estimate how often people search for a keyword', 'One keyword or phrase', 'country', 'language'],
  ['web.backlinks.list', 'Backlinks', 'List links pointing to a domain or URL', 'Public URL or domain', 'limit'],
  ['web.anchors.list', 'Backlink anchor text', 'Find the text other sites use when linking to a page', 'Public URL or domain', 'limit'],
  ['web.backlinks.summary', 'Backlink summary', 'Summarise incoming links and referring domains', 'Public URL or domain'],
  ['web.url.metrics', 'Page SEO metrics', 'Check SEO metrics for a public URL', 'Public URL or domain'],
  ['google.serp.organic', 'Google search rankings', 'Check organic Google results for a search term', 'Search term', 'country', 'language', 'limit'],
  ['google.serp.news', 'Google News results', 'Look up the Google News results for a topic', 'Search term', 'country', 'language', 'limit'],
  ['google.serp.scholar', 'Google Scholar results', 'Find scholarly publications on a topic', 'Search term', 'limit'],
  ['google.serp.maps', 'Google Maps results', 'Find places matching a Google Maps search', 'Search term', 'country', 'language'],
  ['google.serp.local', 'Google local results', 'Find local businesses appearing in Google search', 'Search term', 'country', 'language'],
  ['bing.serp.organic', 'Bing search rankings', 'Check organic Bing results for a search term', 'Search term', 'country', 'language'],
  ['yahoo.serp.organic', 'Yahoo search rankings', 'Check organic Yahoo results for a search term', 'Search term', 'country', 'language'],
  ['google.maps.reviews', 'Google Maps reviews', 'Read public reviews for a Google Maps place', 'Google Maps place ID', 'limit'],
  ['google.ads.transparency', 'Google advertiser transparency', 'Find ads associated with a company domain', 'Company domain'],
  ['meta-ads.library.search', 'Meta Ad Library search', 'Search public ads by keyword', 'Search term', 'country'],
  ['companies.news', 'Company news', 'Find recent news about a company by domain', 'Company domain', 'limit'],
  ['companies.similar', 'Similar companies', 'Find businesses similar to a company by domain', 'Company domain'],
  ['companies.enrich', 'Company profile', 'Look up company details by domain', 'Company domain'],
  ['companies.jobs', 'Company job openings', 'List job openings for a company', 'Company domain', 'limit'],
  ['companies.jobs.search', 'Company job listings search', 'Search job listings associated with a company domain', 'Company domain', 'limit'],
  ['companies.search', 'Company search', 'Find companies matching a search term', 'Search term', 'country', 'limit'],
  ['web.search.news', 'News search', 'Find news coverage of a topic across publishers', 'Search term', 'limit'],
  ['web.search.publications', 'Publication search', 'Find publications covering a topic', 'Search term', 'limit'],
  ['youtube.search.videos', 'YouTube video search', 'Search public YouTube videos by topic', 'Search term'],
  ['youtube.channel.videos', 'YouTube channel videos', 'List videos published by a YouTube channel', 'YouTube channel ID'],
  ['youtube.channel.profile', 'YouTube channel profile', 'Look up public details of a YouTube channel', 'YouTube channel ID'],
  ['youtube.video.detail', 'YouTube video details', 'Read metadata for a public YouTube video', 'Public video ID'],
  ['youtube.video.comments', 'YouTube comments', 'Read comments on a public YouTube video', 'Public video ID'],
  ['reddit.search.posts', 'Reddit search', 'Find public Reddit posts on a topic', 'Search term'],
  ['reddit.subreddit.posts', 'Subreddit posts', 'List posts in a public subreddit', 'Subreddit name'],
  ['reddit.post.detail', 'Reddit post details', 'Read a public Reddit post by ID', 'Reddit post ID'],
  ['x.search.posts', 'X post search', 'Search public posts on X by topic', 'Search term'],
  ['x.user.posts', 'X user posts', 'List public posts by an X user', 'Public username'],
  ['x.user.profile', 'X profile', 'Read a public X profile', 'Public username'],
  ['tiktok.search.videos', 'TikTok video search', 'Find public TikTok videos by topic', 'Search term', 'limit'],
  ['tiktok.video.detail', 'TikTok video details', 'Read public details of a TikTok video', 'Public video ID'],
  ['tiktok.user.profile', 'TikTok profile', 'Read a public TikTok profile', 'Public username'],
  ['instagram.search.users', 'Instagram profile search', 'Find public Instagram profiles by search term', 'Search term'],
  ['instagram.user.posts', 'Instagram posts', 'List public posts from an Instagram profile', 'Public username'],
  ['instagram.user.profile', 'Instagram profile', 'Read a public Instagram profile', 'Public username'],
  ['instagram.hashtag.posts', 'Instagram hashtag posts', 'Find public Instagram posts with a hashtag', 'Hashtag'],
  ['linkedin.company.profile', 'LinkedIn company page', 'Read a public LinkedIn company page', 'LinkedIn company handle'],
  ['linkedin.search.posts', 'LinkedIn post search', 'Find public LinkedIn posts on a topic', 'Search term'],
  ['amazon.product.detail', 'Amazon product details', 'Look up an Amazon product by ASIN', 'Amazon ASIN', 'country'],
  ['amazon.product.reviews', 'Amazon product reviews', 'Read public Amazon product reviews by ASIN', 'Amazon ASIN', 'limit'],
  ['amazon.search.products', 'Amazon product search', 'Find products on Amazon by keyword', 'Search term', 'country'],
  ['g2.product.reviews', 'G2 product reviews', 'Read public software reviews on G2', 'G2 product slug', 'limit'],
]

const code = z.string().regex(/^[a-z]{2}$/i)
const options = {
  country: { type: 'string', description: 'Two-letter country code.' },
  language: { type: 'string', description: 'Two-letter language code.' },
  limit: { type: 'integer', minimum: 1, maximum: 20 },
}

const defineLookup = ([operation, label, summary, subject, ...filters]: Lookup) => {
  const id = 'web_' + operation.replace(/^web\./, '').replaceAll(/[.-]/g, '_')
  const inputSchema = z.object({
    query: z.string().trim().min(1).max(256),
    reason: z.string().trim().min(1).max(240),
    ...(filters.includes('country') ? { country: code.optional() } : {}),
    ...(filters.includes('language') ? { language: code.optional() } : {}),
    ...(filters.includes('limit') ? { limit: z.number().int().min(1).max(20).optional() } : {}),
  }).strict()
  const definition: BuiltinToolDefinition = {
    id, category: 'web', label, summary: summary + '. Uses prepaid Nessie credits.',
    description: summary + '. Public data only. Never send credentials or private information. '
      + 'Nessie asks before the first paid call. If a card is posted, stop and wait for the person.',
    safe: false,
    requiresLiveRequester: true,
    requiresExplicitGrant: true,
    requiresPersonalAssistantGrant: true,
    inputSchema,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 256, description: subject + '.' },
        reason: { type: 'string', minLength: 1, maxLength: 240,
          description: 'In the person’s language, explain why this tool fits their request in one sentence. Omit prices, links and instructions.' },
        ...Object.fromEntries(filters.map(filter => [filter, options[filter]])),
      },
      required: ['query', 'reason'],
    },
  }
  return { definition, operation, inputSchema }
}

const services = lookups.map(defineLookup)
const byId = new Map(services.map(service => [service.definition.id, service]))
export const TREG_PUBLIC_TOOLS = services.map(service => service.definition)
export const TREG_PUBLIC_TOOL_IDS: ReadonlySet<string> = new Set(byId.keys())

export const readTregLookup = (toolName: string, args: unknown) => {
  const service = byId.get(toolName)
  if (!service) throw new Error('Unknown public lookup tool.')
  return { operation: service.operation, label: service.definition.label, input: service.inputSchema.parse(args) }
}

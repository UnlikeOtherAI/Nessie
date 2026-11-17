import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppProperty } from '../property.js'

/**
 * Brave Search (https://api-dashboard.search.brave.com/app/documentation/web-search/get-started).
 * One subscription key in `X-Subscription-Token` reads web, news and image results.
 */

const query: ApiAppProperty = {
  type: 'string', in: 'query', required: true, minLength: 1, maxLength: 400,
  description: 'What to search for. At most 400 characters and 50 words.',
}
const country: ApiAppProperty = {
  type: 'string', in: 'query', required: false, maxLength: 2, pattern: '^[A-Za-z]{2}$',
  description: 'Two-letter country code to take results from, for example US or DE.',
}
const searchLang: ApiAppProperty = {
  type: 'string', in: 'query', required: false, maxLength: 10, pattern: '^[a-z]{2}(-[a-z]{2,4})?$',
  description: 'Language code of the results, for example en, de or pt-br.',
}
const offset: ApiAppProperty = {
  type: 'integer', in: 'query', required: false, minimum: 0, maximum: 9,
  description: 'Page of results to return, counted from 0. Each page holds count results.',
}
const freshness: ApiAppProperty = {
  type: 'string', in: 'query', required: false, maxLength: 22,
  pattern: '^(pd|pw|pm|py|\\d{4}-\\d{2}-\\d{2}to\\d{4}-\\d{2}-\\d{2})$',
  description: 'Only results from this period: pd (last day), pw (last week), pm (last month), py (last year) '
    + 'or a range written YYYY-MM-DDtoYYYY-MM-DD.',
}
const extraSnippets: ApiAppProperty = {
  type: 'boolean', in: 'query', required: false,
  description: 'Return up to five extra text excerpts for each result.',
}
const safesearch = (values: string[]): ApiAppProperty => ({
  type: 'string', in: 'query', required: false, maxLength: 8, enum: values,
  description: `Adult content filter: ${values.join(', ')}.`,
})

export const braveSearch = {
  slug: 'brave-search',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000007',
  name: 'Brave Search',
  vendor: 'Brave',
  website: 'https://brave.com/search/api/',
  documentation: 'https://api-dashboard.search.brave.com/app/documentation/web-search/get-started',
  categories: ['ai_search'],
  listing: {
    shortDescription: 'Let your agents search the web, news and images with your Brave Search API key.',
    longDescription: 'Connect a Brave Search API key. Your agents can search the web, recent news and images, '
      + 'and narrow results by country, language and date. Searches use your key and count against your Brave plan. '
      + 'This app only reads search results.',
    tags: ['search', 'web search', 'news', 'images'],
    aliases: ['brave', 'brave search', 'web search', 'search engine'],
  },
  auth: { method: 'api_key', headerName: 'X-Subscription-Token', valuePrefix: '' },
  baseUrl: 'https://api.search.brave.com/res/v1',
  operations: [
    {
      name: 'web_search', title: 'Search the web', effect: 'read', method: 'GET', path: '/web/search',
      description: 'Search the web. Returns matching pages with their titles, addresses and text excerpts.',
      input: {
        q: query,
        count: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 20,
          description: 'How many results to return, 1 to 20. Defaults to 20.' },
        offset, country, search_lang: searchLang,
        safesearch: safesearch(['off', 'moderate', 'strict']),
        freshness, extra_snippets: extraSnippets,
      },
    },
    {
      name: 'news_search', title: 'Search news', effect: 'read', method: 'GET', path: '/news/search',
      description: 'Search news articles. Returns matching articles with their titles, addresses, sources and ages.',
      input: {
        q: query,
        count: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 50,
          description: 'How many articles to return, 1 to 50. Defaults to 20.' },
        offset, country, search_lang: searchLang,
        safesearch: safesearch(['off', 'moderate', 'strict']),
        freshness, extra_snippets: extraSnippets,
      },
    },
    {
      name: 'image_search', title: 'Search images', effect: 'read', method: 'GET', path: '/images/search',
      description: 'Search images. Returns matching images with their titles, page addresses, sources and thumbnails.',
      input: {
        q: query,
        count: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 200,
          description: 'How many images to return, 1 to 200. Defaults to 50. There are no further pages.' },
        country: { type: 'string', in: 'query', required: false, maxLength: 3, pattern: '^([A-Z]{2}|ALL)$',
          description: 'Two-letter country code in capitals to take results from, for example US, or ALL.' },
        search_lang: searchLang,
        safesearch: safesearch(['off', 'strict']),
        spellcheck: { type: 'boolean', in: 'query', required: false,
          description: 'Correct the spelling of the search before running it. Defaults to true.' },
      },
    },
  ],
  check: { operation: 'web_search', arguments: { q: 'Brave Search', count: 1 } },
} satisfies ApiAppDefinitionInput

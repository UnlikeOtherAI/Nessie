import type { ApiAppDefinitionInput } from '../definition.js'

/**
 * Google Ads, read-only, through the Google Ads API v26 REST interface
 * (https://developers.google.com/google-ads/api/rest/overview), the newest
 * major version on 11 November 2026
 * (https://developers.google.com/google-ads/api/docs/sunset-dates).
 *
 * The person signs in with Google (OAuth, scope
 * `https://www.googleapis.com/auth/adwords`,
 * https://developers.google.com/google-ads/api/rest/auth). Google issues a
 * refresh token only for offline access, so the definition fixes
 * `access_type=offline` and `prompt=consent` on the authorization request;
 * without them the connection would lapse when its one-hour access token
 * expires. Google sunset developer tokens on 9 September 2026: "this is
 * optional and ignored by the API servers"
 * (https://developers.google.com/google-ads/api/docs/api-policy/developer-token),
 * so none is sent. Access now belongs to the operator's Google Cloud project,
 * which needs Explorer access or above to reach production accounts
 * (https://developers.google.com/google-ads/api/docs/api-policy/access-levels).
 *
 * The `login-customer-id` header names the manager account a person reaches
 * an account through, written without hyphens; it is required then and left
 * out otherwise (https://developers.google.com/google-ads/api/docs/concepts/call-structure),
 * so it is an optional connection field.
 *
 * Operations: `GET /customers:listAccessibleCustomers` and
 * `POST /customers/<id>/googleAds:search` (GoogleAdsService.Search, which
 * answers a Google Ads Query Language query and pages at up to 10,000 rows,
 * https://developers.google.com/google-ads/api/reference/rpc/v26/GoogleAdsService/Search).
 * Search only reads; there is no mutate operation here.
 */

const customerId = {
  type: 'string', in: 'path', required: true, minLength: 10, maxLength: 10, pattern: '^[0-9]{10}$',
  description: 'The Google Ads account\'s 10-digit customer id, without hyphens, from customers_list.',
} as const

export const googleAds = {
  slug: 'google-ads',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000203',
  name: 'Google Ads',
  vendor: 'Google',
  website: 'https://ads.google.com',
  documentation: 'https://developers.google.com/google-ads/api/rest/overview',
  categories: ['marketing', 'analytics'],
  listing: {
    shortDescription: 'Let your agents read your Google Ads accounts, campaigns and their results.',
    longDescription: 'Sign in with the Google account that manages your ads. Your agents can list the Google Ads '
      + 'accounts you can reach and report on campaigns, ad groups, ads, keywords, budgets and their results with '
      + 'Google Ads queries. The connection only reads: agents cannot change a campaign, a bid or a budget. Google '
      + 'applies the permissions of the account that signed in.',
    tags: ['ads', 'advertising', 'campaigns', 'ppc', 'reporting'],
    aliases: ['google ads', 'adwords', 'google adwords', 'ppc', 'search ads'],
  },
  auth: {
    method: 'oauth2',
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://www.googleapis.com/auth/adwords'],
    clientSource: 'operator_or_instance',
    authorizationParams: { access_type: 'offline', prompt: 'consent' },
  },
  connectionFields: [{
    key: 'loginCustomerId', kind: 'manager_account_id', pattern: '^[0-9]{10}$', example: '1234567890',
    required: false,
  }],
  baseUrl: 'https://googleads.googleapis.com/v26',
  fieldHeaders: { 'login-customer-id': 'loginCustomerId' },
  operations: [
    {
      name: 'customers_list', title: 'List the accounts you can reach', effect: 'read', method: 'GET',
      path: '/customers:listAccessibleCustomers',
      description: 'List the Google Ads accounts the signed-in Google user can reach directly, as resource names '
        + 'such as customers/1234567890. The number after customers/ is the customer id the search needs.',
      input: {},
    },
    {
      name: 'search', title: 'Search with a Google Ads query', effect: 'read', method: 'POST',
      path: '/customers/{customer_id}/googleAds:search',
      description: 'Run a Google Ads Query Language (GAQL) query against one account and return the matching rows. '
        + 'Name the resource and fields, filter with WHERE and a date range, and always add LIMIT, for example: '
        + 'SELECT campaign.name, metrics.clicks, metrics.cost_micros FROM campaign WHERE '
        + 'segments.date DURING LAST_30_DAYS ORDER BY metrics.clicks DESC LIMIT 50. Costs are in micros (millionths '
        + 'of the account currency). A page holds up to 10,000 rows and an answer over 2 MiB fails, so keep LIMIT '
        + 'small and use next_page_token for more.',
      input: {
        customer_id: customerId,
        query: { type: 'string', in: 'body', required: true, minLength: 10, maxLength: 10_000,
          description: 'The GAQL query.' },
        page_token: { type: 'string', in: 'body', path: 'pageToken', required: false, minLength: 1, maxLength: 2000,
          pattern: '^[A-Za-z0-9_=+/-]+$', description: 'The nextPageToken from the previous page.' },
      },
    },
  ],
  check: { operation: 'customers_list', arguments: {} },
} satisfies ApiAppDefinitionInput

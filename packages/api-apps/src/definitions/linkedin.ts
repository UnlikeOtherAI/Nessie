import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * LinkedIn (https://learn.microsoft.com/en-us/linkedin/), signed in with the
 * three-legged OAuth 2 flow
 * (https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow).
 * Posts and organisation roles use the versioned Marketing APIs, which need
 * `Linkedin-Version` (here 202611) and `X-Restli-Protocol-Version: 2.0.0`
 * (https://learn.microsoft.com/en-us/linkedin/marketing/versioning). The
 * organisation scopes belong to LinkedIn's Community Management API, which
 * LinkedIn grants an application only after review: until the client in use
 * has it, LinkedIn refuses the sign-in.
 *
 * A post is always published to the main feed with no third-party
 * distribution; LinkedIn's Posts API has no drafts, so each post is a write.
 */

const URN = '^urn:li:(person|organization):[A-Za-z0-9_-]{1,64}$'
const author = (where: 'query' | 'body', description: string): ApiAppPropertyInput => ({
  type: 'string', in: where, required: true, maxLength: 100, pattern: URN, description,
})

export const linkedin = {
  slug: 'linkedin',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000014',
  name: 'LinkedIn',
  vendor: 'LinkedIn',
  website: 'https://www.linkedin.com',
  documentation: 'https://learn.microsoft.com/en-us/linkedin/',
  categories: ['marketing', 'communication'],
  listing: {
    shortDescription: 'Let your agents read your LinkedIn pages\' posts and publish posts after you approve them.',
    longDescription: 'Sign in with LinkedIn. Your agents can read your profile, list the company pages you manage and '
      + 'read their recent posts. They can publish a post as you or as a page you manage, and each post is published '
      + 'only after you approve it.',
    tags: ['social media', 'posts', 'company page', 'marketing'],
    aliases: ['linkedin', 'linked in', 'linkedin pages'],
  },
  auth: {
    method: 'oauth2',
    authorizationUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    scopes: ['openid', 'profile', 'email', 'w_member_social', 'r_organization_admin', 'r_organization_social',
      'w_organization_social'],
    clientSource: 'operator_or_instance',
  },
  baseUrl: 'https://api.linkedin.com',
  headers: { 'Linkedin-Version': '202611', 'X-Restli-Protocol-Version': '2.0.0' },
  operations: [
    {
      name: 'me_get', title: 'Read the signed-in member', effect: 'read', method: 'GET', path: '/v2/userinfo',
      description: 'Read the LinkedIn member this connection signed in as: their name, email and id. Their author id '
        + 'for posts is urn:li:person: followed by the sub value.',
      input: {},
    },
    {
      name: 'organizations_list', title: 'List the pages you manage', effect: 'read', method: 'GET',
      path: '/rest/organizationAcls',
      description: 'List the LinkedIn company pages the signed-in member administers, with each page\'s id as '
        + 'urn:li:organization:<id> and the member\'s role.',
      input: {
        count: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many to return, 1 to 100. Defaults to 10.' },
        start: { type: 'integer', in: 'query', required: false, minimum: 0, maximum: 10_000,
          description: 'How many to skip, for paging.' },
      },
      fixed: { query: { q: 'roleAssignee', role: 'ADMINISTRATOR', state: 'APPROVED' } },
    },
    {
      name: 'posts_list', title: 'List a page\'s or member\'s posts', effect: 'read', method: 'GET', path: '/rest/posts',
      description: 'List the posts of a company page or member, most recently changed first, with each post\'s id, '
        + 'text, visibility and dates.',
      input: {
        author: author('query', 'The page (urn:li:organization:<id>) or member (urn:li:person:<id>) whose posts to '
          + 'list.'),
        count: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many to return, 1 to 100. Defaults to 10.' },
        start: { type: 'integer', in: 'query', required: false, minimum: 0, maximum: 10_000,
          description: 'How many to skip, for paging.' },
      },
      fixed: { query: { q: 'author', sortBy: 'LAST_MODIFIED' } },
    },
    {
      name: 'post_create', title: 'Publish a post', effect: 'write', method: 'POST', path: '/rest/posts',
      description: 'Publish a text post to the LinkedIn feed as the signed-in member or as a page they manage. The '
        + 'person is asked to approve each post first. LinkedIn returns no body; list the author\'s posts to find it.',
      input: {
        author: author('body', 'Who posts: urn:li:person:<id> for the member, or urn:li:organization:<id> for a page '
          + 'they manage.'),
        commentary: { type: 'string', in: 'body', required: true, minLength: 1, maxLength: 3000,
          description: 'Text of the post.' },
        visibility: { type: 'string', in: 'body', required: true, maxLength: 9, enum: ['PUBLIC', 'CONNECTIONS'],
          description: 'PUBLIC for anyone, or CONNECTIONS for a member\'s connections only.' },
      },
      fixed: { body: {
        lifecycleState: 'PUBLISHED',
        'distribution.feedDistribution': 'MAIN_FEED',
        'distribution.targetEntities': [],
        'distribution.thirdPartyDistributionChannels': [],
        isReshareDisabledByAuthor: false,
      } },
    },
  ],
  check: { operation: 'me_get', arguments: {} },
} satisfies ApiAppDefinitionInput

import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppProperty } from '../property.js'

/**
 * Zendesk Support (https://developer.zendesk.com/api-reference/). Each account
 * lives at `https://<subdomain>.zendesk.com`. Zendesk deprecates API tokens and
 * requires OAuth for an app that other Zendesk accounts use, so this app signs
 * in with OAuth (authorization code with PKCE) against the account's own
 * subdomain: with Zendesk's global client once the operator holds one, or the
 * person's own OAuth client until then.
 */

const id = (description: string): ApiAppProperty => ({
  type: 'integer', in: 'path', required: true, minimum: 1, maximum: 9_007_199_254_740_991, description,
})
const page = (maximum: number): ApiAppProperty => ({
  type: 'integer', in: 'query', required: false, minimum: 1, maximum,
  description: 'Page of results to return, counted from 1.',
})
const perPage: ApiAppProperty = {
  type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
  description: 'How many results each page holds, 1 to 100.',
}
const sortOrder = (fallback: string): ApiAppProperty => ({
  type: 'string', in: 'query', required: false, maxLength: 4, enum: ['asc', 'desc'],
  description: `Order direction: asc or desc. Defaults to ${fallback}.`,
})

export const zendesk = {
  slug: 'zendesk',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000a',
  name: 'Zendesk',
  vendor: 'Zendesk',
  website: 'https://www.zendesk.com',
  documentation: 'https://developer.zendesk.com/api-reference/',
  categories: ['customer_support'],
  listing: {
    shortDescription: 'Let your agents read and search Zendesk tickets and users, and comment on tickets.',
    longDescription: 'Sign in to your Zendesk account. Your agents can list, read and search tickets with their '
      + 'comments, and look up users. They can add a public reply or an internal note to a ticket, and each comment '
      + 'is sent only after you approve it. Zendesk applies the permissions of the person who signed in.',
    tags: ['help desk', 'tickets', 'support', 'customer service'],
    aliases: ['zendesk', 'zendesk support', 'zendesk tickets'],
  },
  auth: {
    method: 'oauth2',
    authorizationUrl: 'https://{subdomain}.zendesk.com/oauth/authorizations/new',
    tokenUrl: 'https://{subdomain}.zendesk.com/oauth/tokens',
    scopes: ['read', 'tickets:write'],
    clientSource: 'operator_or_instance',
  },
  connectionFields: [{
    key: 'subdomain', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'yourcompany',
    required: true,
  }],
  baseUrl: 'https://{subdomain}.zendesk.com/api/v2',
  operations: [
    {
      name: 'user_me', title: 'Read the signed-in user', effect: 'read', method: 'GET', path: '/users/me',
      description: 'Read the Zendesk user this connection signed in as, with their name, email and role.',
      input: {},
    },
    {
      name: 'tickets_list', title: 'List tickets', effect: 'read', method: 'GET', path: '/tickets',
      description: 'List Zendesk tickets with their subject, status, priority, requester and assignee. Archived '
        + 'tickets are not included; use search to filter by status or text.',
      input: {
        sort_by: { type: 'string', in: 'query', required: false, maxLength: 20,
          enum: ['id', 'subject', 'created_at', 'updated_at', 'status', 'requester', 'group', 'assignee'],
          description: 'Field to order by.' },
        sort_order: sortOrder('asc'),
        page: page(100), per_page: perPage,
      },
    },
    {
      name: 'ticket_get', title: 'Read a ticket', effect: 'read', method: 'GET', path: '/tickets/{ticket_id}',
      description: 'Read one Zendesk ticket with its subject, description, status, priority, tags and people.',
      input: { ticket_id: id('Id of the ticket.') },
    },
    {
      name: 'ticket_comments_list', title: 'Read a ticket\'s comments', effect: 'read', method: 'GET',
      path: '/tickets/{ticket_id}/comments',
      description: 'List the comments on a Zendesk ticket, oldest first, with each one\'s text, author and whether '
        + 'it is public or an internal note.',
      input: {
        ticket_id: id('Id of the ticket.'),
        sort_order: sortOrder('asc'),
        page: page(100), per_page: perPage,
      },
    },
    {
      name: 'users_list', title: 'List users', effect: 'read', method: 'GET', path: '/users',
      description: 'List Zendesk users with their name, email and role.',
      input: {
        role: { type: 'string', in: 'query', required: false, maxLength: 10, enum: ['end-user', 'agent', 'admin'],
          description: 'Only users with this role: end-user (customers), agent or admin.' },
        page: page(100), per_page: perPage,
      },
    },
    {
      name: 'user_get', title: 'Read a user', effect: 'read', method: 'GET', path: '/users/{user_id}',
      description: 'Read one Zendesk user.',
      input: { user_id: id('Id of the user.') },
    },
    {
      name: 'search', title: 'Search tickets, users and organisations', effect: 'read', method: 'GET', path: '/search',
      description: 'Search Zendesk with its query syntax, for example "type:ticket status:open printer" or '
        + '"type:user email:jane@example.com". Returns at most 1,000 results, 100 per page.',
      input: {
        query: { type: 'string', in: 'query', required: true, minLength: 1, maxLength: 1000,
          description: 'The search, in Zendesk search syntax.' },
        sort_by: { type: 'string', in: 'query', required: false, maxLength: 20,
          enum: ['updated_at', 'created_at', 'priority', 'status', 'ticket_type'],
          description: 'Field to order by. Defaults to relevance.' },
        sort_order: sortOrder('desc'),
        page: page(10), per_page: perPage,
      },
    },
    {
      name: 'ticket_comment_add', title: 'Comment on a ticket', effect: 'write', method: 'PUT',
      path: '/tickets/{ticket_id}',
      description: 'Add a comment to a Zendesk ticket: a public reply the requester sees, or an internal note only '
        + 'agents see. The person is asked to approve each comment first.',
      input: {
        ticket_id: id('Id of the ticket to comment on.'),
        comment: { type: 'string', in: 'body', path: 'ticket.comment.body', required: true, minLength: 1,
          maxLength: 65_536, description: 'Text of the comment, up to 64 KB.' },
        public: { type: 'boolean', in: 'body', path: 'ticket.comment.public', required: true,
          description: 'true for a public reply the requester sees, false for an internal note.' },
      },
    },
  ],
  check: { operation: 'user_me', arguments: {} },
} satisfies ApiAppDefinitionInput

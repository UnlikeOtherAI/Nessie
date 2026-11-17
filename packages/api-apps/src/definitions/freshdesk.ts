import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppProperty } from '../property.js'

/**
 * Freshdesk (https://developers.freshdesk.com/api/). Each account lives at
 * `https://<subdomain>.freshdesk.com/api/v2`, and the API key is sent with
 * Basic authentication as the user name, with any password (`X`).
 */

const id = (where: 'path' | 'query', required: boolean, description: string): ApiAppProperty => ({
  type: 'integer', in: where, required, minimum: 1, maximum: 999_999_999_999, description,
})
const page: ApiAppProperty = {
  type: 'integer', in: 'query', required: false, minimum: 1, maximum: 300,
  description: 'Page of results to return, counted from 1.',
}
const perPage: ApiAppProperty = {
  type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
  description: 'How many results each page holds, 1 to 100. Defaults to 30.',
}
const timestamp: ApiAppProperty = {
  type: 'string', in: 'query', required: false, maxLength: 30,
  pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}Z)?$',
  description: 'Only tickets updated at or after this time, written like 2026-01-19T02:00:00Z.',
}
const includes = (values: string[], description: string): ApiAppProperty => ({
  type: 'string', in: 'query', required: false, maxLength: 100,
  pattern: `^(${values.join('|')})(,(${values.join('|')}))*$`, description,
})
const emails = (description: string): ApiAppProperty => ({
  type: 'array', in: 'body', required: false, maxItems: 50, description,
  items: { type: 'string', maxLength: 254, pattern: '^[^\\s@]+@[^\\s@]+$' },
})
const htmlBody: ApiAppProperty = {
  type: 'string', in: 'body', required: true, minLength: 1, maxLength: 60_000,
  description: 'The text, as HTML. Plain text with <br> line breaks is fine.',
}

export const freshdesk = {
  slug: 'freshdesk',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000009',
  name: 'Freshdesk',
  vendor: 'Freshworks',
  website: 'https://www.freshworks.com/freshdesk/',
  documentation: 'https://developers.freshdesk.com/api/',
  categories: ['customer_support'],
  listing: {
    shortDescription: 'Let your agents read Freshdesk tickets and contacts, reply and add private notes.',
    longDescription: 'Connect your Freshdesk account with its address and an API key. Your agents can list and read '
      + 'tickets with their conversations, and look up contacts. They can reply to a ticket or add a private note, and '
      + 'each reply or note is sent only after you approve it. Freshdesk applies the permissions of the agent whose key '
      + 'you use.',
    tags: ['help desk', 'tickets', 'support', 'customer service'],
    aliases: ['freshdesk', 'freshworks', 'freshdesk tickets'],
  },
  auth: { method: 'basic', username: { from: 'credential' }, password: { from: 'fixed', value: 'X' } },
  connectionFields: [{
    key: 'subdomain', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'yourcompany',
    required: true,
  }],
  baseUrl: 'https://{subdomain}.freshdesk.com/api/v2',
  operations: [
    {
      name: 'agent_me', title: 'Read the connected agent', effect: 'read', method: 'GET', path: '/agents/me',
      description: 'Read the Freshdesk agent whose API key this connection uses.',
      input: {},
    },
    {
      name: 'tickets_list', title: 'List tickets', effect: 'read', method: 'GET', path: '/tickets',
      description: 'List Freshdesk tickets, newest first unless ordered otherwise. Without filter or updated_since, '
        + 'only tickets created in the last 30 days are returned. Deleted and spam tickets appear only with that filter.',
      input: {
        filter: { type: 'string', in: 'query', required: false, maxLength: 20,
          enum: ['new_and_my_open', 'watching', 'spam', 'deleted'],
          description: 'A predefined view: new_and_my_open, watching, spam or deleted.' },
        requester_id: id('query', false, 'Only tickets raised by this contact id.'),
        email: { type: 'string', in: 'query', required: false, maxLength: 254, pattern: '^[^\\s@]+@[^\\s@]+$',
          description: 'Only tickets raised by the contact with this email address.' },
        company_id: id('query', false, 'Only tickets from this company id.'),
        updated_since: timestamp,
        order_by: { type: 'string', in: 'query', required: false, maxLength: 20,
          enum: ['created_at', 'due_by', 'updated_at', 'status'],
          description: 'Field to order by: created_at (the default), due_by, updated_at or status.' },
        order_type: { type: 'string', in: 'query', required: false, maxLength: 4, enum: ['asc', 'desc'],
          description: 'Order direction: desc (the default) or asc.' },
        include: includes(['stats', 'requester', 'description'],
          'Extra details, comma-separated: stats (closed, resolved and first response times), requester '
            + '(name, email, phone) and description (the ticket text).'),
        page, per_page: perPage,
      },
    },
    {
      name: 'ticket_get', title: 'Read a ticket', effect: 'read', method: 'GET', path: '/tickets/{ticket_id}',
      description: 'Read one Freshdesk ticket with its subject, description, status, priority and requester.',
      input: {
        ticket_id: id('path', true, 'Id of the ticket.'),
        include: includes(['conversations', 'requester', 'company', 'stats'],
          'Extra details, comma-separated: conversations (the first ten replies and notes), requester, company '
            + 'and stats.'),
      },
    },
    {
      name: 'ticket_conversations_list', title: 'Read a ticket\'s conversation', effect: 'read', method: 'GET',
      path: '/tickets/{ticket_id}/conversations',
      description: 'List the replies and notes on a Freshdesk ticket, oldest first, with each one\'s text, author, '
        + 'whether it is private and whether it came from the customer.',
      input: { ticket_id: id('path', true, 'Id of the ticket.'), page, per_page: perPage },
    },
    {
      name: 'contacts_list', title: 'List contacts', effect: 'read', method: 'GET', path: '/contacts',
      description: 'List Freshdesk contacts, with each contact\'s id, name, email, phone and company.',
      input: { page, per_page: perPage },
    },
    {
      name: 'contact_get', title: 'Read a contact', effect: 'read', method: 'GET', path: '/contacts/{contact_id}',
      description: 'Read one Freshdesk contact.',
      input: { contact_id: id('path', true, 'Id of the contact.') },
    },
    {
      name: 'ticket_reply', title: 'Reply to a ticket', effect: 'write', method: 'POST',
      path: '/tickets/{ticket_id}/reply',
      description: 'Send a reply to the customer on a Freshdesk ticket, from the help desk\'s support address. '
        + 'The person is asked to approve each reply first.',
      input: {
        ticket_id: id('path', true, 'Id of the ticket to reply to.'),
        body: htmlBody,
        cc_emails: emails('Email addresses to copy on the reply.'),
        bcc_emails: emails('Email addresses to blind-copy on the reply.'),
      },
    },
    {
      name: 'ticket_note_add', title: 'Add a private note to a ticket', effect: 'write', method: 'POST',
      path: '/tickets/{ticket_id}/notes',
      description: 'Add a private note to a Freshdesk ticket. Only help desk agents see it; the customer does not. '
        + 'The person is asked to approve each note first.',
      input: {
        ticket_id: id('path', true, 'Id of the ticket.'),
        body: htmlBody,
        notify_emails: emails('Email addresses of agents to tell about the note.'),
      },
    },
  ],
  check: { operation: 'agent_me', arguments: {} },
} satisfies ApiAppDefinitionInput

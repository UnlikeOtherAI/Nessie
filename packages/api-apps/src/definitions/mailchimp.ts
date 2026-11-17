import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * Mailchimp Marketing API (https://mailchimp.com/developer/marketing/api/).
 * Mailchimp's current documentation gives one root for every account,
 * `https://api.mailchimp.com/3.0/`, and accepts an API key as a bearer token
 * (https://mailchimp.com/developer/marketing/api-concepts/authentication.md),
 * so the address does not depend on the key's data-centre suffix.
 */

const mailchimpId = (where: 'path' | 'query', required: boolean, description: string): ApiAppPropertyInput => ({
  type: 'string', in: where, required, minLength: 1, maxLength: 50, pattern: '^[A-Za-z0-9_-]{1,50}$', description,
})
const count: ApiAppPropertyInput = {
  type: 'integer', in: 'query', required: false, minimum: 1, maximum: 1000,
  description: 'How many to return, 1 to 1000. Defaults to 10.',
}
const offset: ApiAppPropertyInput = {
  type: 'integer', in: 'query', required: false, minimum: 0, maximum: 1_000_000,
  description: 'How many to skip, for paging.',
}
const ISO = '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}(Z|[+-]\\d{2}:\\d{2})?)?$'

export const mailchimp = {
  slug: 'mailchimp',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000011',
  name: 'Mailchimp',
  vendor: 'Intuit Mailchimp',
  website: 'https://mailchimp.com',
  documentation: 'https://mailchimp.com/developer/marketing/api/',
  categories: ['marketing'],
  listing: {
    shortDescription: 'Let your agents read Mailchimp audiences, contacts and campaign results, and add contacts.',
    longDescription: 'Connect Mailchimp with an API key. Your agents can list your audiences and their contacts, '
      + 'search contacts, list campaigns and read a campaign\'s results. They can add a contact to an audience after '
      + 'you approve it, usually as pending so Mailchimp asks the person to confirm. A Mailchimp key reaches your whole '
      + 'account.',
    tags: ['email marketing', 'newsletter', 'audiences', 'campaigns', 'contacts'],
    aliases: ['mailchimp', 'mail chimp', 'intuit mailchimp'],
  },
  auth: { method: 'bearer' },
  baseUrl: 'https://api.mailchimp.com/3.0',
  operations: [
    {
      name: 'lists_list', title: 'List audiences', effect: 'read', method: 'GET', path: '/lists',
      description: 'List the account\'s audiences (lists) with each one\'s id, name, contact counts and campaign '
        + 'defaults.',
      input: {
        count, offset,
        email: { type: 'string', in: 'query', required: false, maxLength: 254, pattern: '^[^\\s@]+@[^\\s@]+$',
          description: 'Only audiences that contain this email address.' },
      },
    },
    {
      name: 'members_list', title: 'List an audience\'s contacts', effect: 'read', method: 'GET',
      path: '/lists/{list_id}/members',
      description: 'List the contacts in an audience with each one\'s email address, status, name fields, tags and '
        + 'when they last changed.',
      input: {
        list_id: mailchimpId('path', true, 'Id of the audience, from lists_list.'),
        status: { type: 'string', in: 'query', required: false, maxLength: 13,
          enum: ['subscribed', 'unsubscribed', 'cleaned', 'pending', 'transactional', 'archived'],
          description: 'Only contacts with this status.' },
        since_last_changed: { type: 'string', in: 'query', required: false, maxLength: 30, pattern: ISO,
          description: 'Only contacts changed after this time, such as 2026-11-01T00:00:00Z.' },
        count, offset,
      },
    },
    {
      name: 'members_search', title: 'Search contacts', effect: 'read', method: 'GET', path: '/search-members',
      description: 'Find contacts by email address or first or last name, across audiences or in one.',
      input: {
        query: { type: 'string', in: 'query', required: true, minLength: 1, maxLength: 200,
          description: 'An email address, or a first or last name.' },
        list_id: mailchimpId('query', false, 'Only in this audience, from lists_list.'),
      },
    },
    {
      name: 'campaigns_list', title: 'List campaigns', effect: 'read', method: 'GET', path: '/campaigns',
      description: 'List campaigns with each one\'s id, type, status, subject, audience and send time.',
      input: {
        status: { type: 'string', in: 'query', required: false, maxLength: 9,
          enum: ['save', 'paused', 'schedule', 'sending', 'sent'],
          description: 'Only campaigns with this status: save (a draft), paused, schedule, sending or sent.' },
        list_id: mailchimpId('query', false, 'Only campaigns sent to this audience.'),
        since_send_time: { type: 'string', in: 'query', required: false, maxLength: 30, pattern: ISO,
          description: 'Only campaigns sent after this time.' },
        sort_field: { type: 'string', in: 'query', required: false, maxLength: 11, enum: ['create_time', 'send_time'],
          description: 'Field to order by.' },
        sort_dir: { type: 'string', in: 'query', required: false, maxLength: 4, enum: ['ASC', 'DESC'],
          description: 'ASC or DESC.' },
        count, offset,
      },
    },
    {
      name: 'campaign_report_get', title: 'Read a campaign\'s results', effect: 'read', method: 'GET',
      path: '/reports/{campaign_id}',
      description: 'Read a sent campaign\'s results: emails sent, opens, clicks, bounces, unsubscribes and their rates.',
      input: { campaign_id: mailchimpId('path', true, 'Id of the campaign, from campaigns_list.') },
    },
    {
      name: 'member_add', title: 'Add a contact to an audience', effect: 'write', method: 'POST',
      path: '/lists/{list_id}/members',
      description: 'Add a contact to an audience. With status pending, Mailchimp emails the person to confirm before '
        + 'they are subscribed. The person is asked to approve each contact first.',
      input: {
        list_id: mailchimpId('path', true, 'Id of the audience, from lists_list.'),
        email_address: { type: 'string', in: 'body', required: true, maxLength: 254, pattern: '^[^\\s@]+@[^\\s@]+$',
          description: 'The contact\'s email address.' },
        status: { type: 'string', in: 'body', required: true, maxLength: 10, enum: ['pending', 'subscribed'],
          description: 'pending sends a confirmation email first; subscribed adds them at once, only for someone who '
            + 'has already agreed to receive email.' },
        first_name: { type: 'string', in: 'body', path: 'merge_fields.FNAME', required: false, maxLength: 255,
          description: 'First name.' },
        last_name: { type: 'string', in: 'body', path: 'merge_fields.LNAME', required: false, maxLength: 255,
          description: 'Last name.' },
        tags: { type: 'array', in: 'body', required: false, maxItems: 20,
          items: { type: 'string', minLength: 1, maxLength: 100 }, description: 'Tags to give the contact.' },
      },
    },
  ],
  check: { operation: 'lists_list', arguments: { count: 1 } },
} satisfies ApiAppDefinitionInput

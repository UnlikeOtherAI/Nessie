import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * Square (https://developer.squareup.com/reference/square), production
 * environment, API version 2026-09-16. A seller connects with the personal
 * access token of an application in their own Square Developer Console
 * (https://developer.squareup.com/docs/build-basics/access-tokens), sent as a
 * bearer token. Square's invoices start as drafts: creating one sends nothing
 * to the customer, and this app has no way to publish it.
 */

const squareId = (
  where: 'path' | 'query' | 'body', required: boolean, description: string, path?: string,
): ApiAppPropertyInput => ({
  type: 'string', in: where, required, minLength: 1, maxLength: 192, pattern: '^[A-Za-z0-9_:-]{1,192}$', description,
  ...(path ? { path } : {}),
})
const cursor = (where: 'query' | 'body'): ApiAppPropertyInput => ({
  type: 'string', in: where, required: false, minLength: 1, maxLength: 2000,
  description: 'Cursor from the previous page\'s answer, to read the next page.',
})
const RFC3339 = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,6})?(Z|[+-]\\d{2}:\\d{2})$'
const time = (where: 'query' | 'body', description: string, path?: string): ApiAppPropertyInput => ({
  type: 'string', in: where, required: false, maxLength: 35, pattern: RFC3339, description, ...(path ? { path } : {}),
})
const idempotencyKey: ApiAppPropertyInput = {
  type: 'string', in: 'body', required: true, minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_-]{1,128}$',
  description: 'A unique value you choose for this request, such as a UUID. Sending the same key again returns the '
    + 'first result instead of creating a second one.',
}

export const square = {
  slug: 'square',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000f',
  name: 'Square',
  vendor: 'Block',
  website: 'https://squareup.com',
  documentation: 'https://developer.squareup.com/reference/square',
  categories: ['commerce', 'finance'],
  listing: {
    shortDescription: 'Let your agents read Square payments, orders, customers and invoices, and draft invoices.',
    longDescription: 'Connect your Square account with a personal access token. Your agents can list your locations, '
      + 'payments, orders, customers and invoices. They can create an order and a draft invoice for it after you '
      + 'approve the order; a draft invoice is not sent to the customer until you publish it in Square.',
    tags: ['payments', 'point of sale', 'invoices', 'orders', 'commerce'],
    aliases: ['square', 'square pos', 'squareup', 'square payments'],
  },
  auth: { method: 'bearer' },
  baseUrl: 'https://connect.squareup.com/v2',
  headers: { 'Square-Version': '2026-09-16' },
  operations: [
    {
      name: 'locations_list', title: 'List locations', effect: 'read', method: 'GET', path: '/locations',
      description: 'List the seller\'s business locations with each one\'s id, name, address, currency and status. '
        + 'Most other operations need a location id from here.',
      input: {},
    },
    {
      name: 'payments_list', title: 'List payments', effect: 'read', method: 'GET', path: '/payments',
      description: 'List payments taken, with each payment\'s id, amount, status, card or source, order id and time.',
      input: {
        location_id: squareId('query', false, 'Only payments at this location id, from locations_list.'),
        begin_time: time('query', 'Only payments created at or after this time, such as 2026-11-01T00:00:00Z.'),
        end_time: time('query', 'Only payments created before this time.'),
        sort_order: { type: 'string', in: 'query', required: false, maxLength: 4, enum: ['DESC', 'ASC'],
          description: 'DESC (newest first, the default) or ASC.' },
        limit: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many to return, 1 to 100. Defaults to 100.' },
        cursor: cursor('query'),
      },
    },
    {
      name: 'orders_search', title: 'Search orders', effect: 'read', method: 'POST', path: '/orders/search',
      description: 'Find orders at one or more locations, newest first, with each order\'s id, state, items, totals, '
        + 'customer and time. Nothing is changed.',
      input: {
        location_ids: { type: 'array', in: 'body', required: true, minItems: 1, maxItems: 10,
          items: { type: 'string', minLength: 1, maxLength: 192, pattern: '^[A-Za-z0-9_:-]{1,192}$' },
          description: 'Location ids to search, 1 to 10, from locations_list.' },
        states: { type: 'array', in: 'body', path: 'query.filter.state_filter.states', required: false, maxItems: 4,
          items: { type: 'string', maxLength: 9, enum: ['OPEN', 'COMPLETED', 'CANCELED', 'DRAFT'] },
          description: 'Only orders in these states.' },
        customer_ids: { type: 'array', in: 'body', path: 'query.filter.customer_filter.customer_ids', required: false,
          maxItems: 10, items: { type: 'string', minLength: 1, maxLength: 192, pattern: '^[A-Za-z0-9_:-]{1,192}$' },
          description: 'Only orders of these customer ids.' },
        created_after: time('body', 'Only orders created at or after this time.',
          'query.filter.date_time_filter.created_at.start_at'),
        created_before: time('body', 'Only orders created before this time.',
          'query.filter.date_time_filter.created_at.end_at'),
        limit: { type: 'integer', in: 'body', required: false, minimum: 1, maximum: 100,
          description: 'How many to return, 1 to 100.' },
        cursor: cursor('body'),
      },
      fixed: { body: { 'query.sort.sort_field': 'CREATED_AT', 'query.sort.sort_order': 'DESC' } },
    },
    {
      name: 'customers_list', title: 'List customers', effect: 'read', method: 'GET', path: '/customers',
      description: 'List the seller\'s customer profiles with each one\'s id, name, email, phone and company.',
      input: {
        limit: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
          description: 'How many to return, 1 to 100.' },
        cursor: cursor('query'),
      },
    },
    {
      name: 'customer_get', title: 'Read a customer', effect: 'read', method: 'GET', path: '/customers/{customer_id}',
      description: 'Read one customer profile with its contact details, address, note and groups.',
      input: { customer_id: squareId('path', true, 'Id of the customer, from customers_list.') },
    },
    {
      name: 'invoices_list', title: 'List invoices', effect: 'read', method: 'GET', path: '/invoices',
      description: 'List the invoices of one location with each invoice\'s id, number, status, recipient, amounts and '
        + 'due dates.',
      input: {
        location_id: squareId('query', true, 'The location id, from locations_list.'),
        limit: { type: 'integer', in: 'query', required: false, minimum: 1, maximum: 200,
          description: 'How many to return, 1 to 200. Defaults to 100.' },
        cursor: cursor('query'),
      },
    },
    {
      name: 'invoice_get', title: 'Read an invoice', effect: 'read', method: 'GET', path: '/invoices/{invoice_id}',
      description: 'Read one invoice with its status, recipient, payment requests, amounts and public address.',
      input: { invoice_id: squareId('path', true, 'Id of the invoice, from invoices_list.') },
    },
    {
      name: 'order_create', title: 'Create an order', effect: 'write', method: 'POST', path: '/orders',
      description: 'Create an open order at a location, with its line items, for a customer. It takes no payment; it '
        + 'is what a draft invoice bills. The person is asked to approve each order first.',
      input: {
        idempotency_key: idempotencyKey,
        location_id: squareId('body', true, 'The location id, from locations_list.', 'order.location_id'),
        customer_id: squareId('body', false, 'The customer\'s id, from customers_list.', 'order.customer_id'),
        line_items: { type: 'array', in: 'body', path: 'order.line_items', required: true, minItems: 1, maxItems: 100,
          description: 'The items, each with a name, a quantity and a price per unit.',
          items: { type: 'object', properties: {
            name: { type: 'string', required: true, minLength: 1, maxLength: 512, description: 'What is sold.' },
            quantity: { type: 'string', required: true, maxLength: 12, pattern: '^[0-9]{1,6}(\\.[0-9]{1,5})?$',
              description: 'How many, written as text, such as 1 or 2.5.' },
            amount: { type: 'integer', path: 'base_price_money.amount', required: true, minimum: 0,
              maximum: 100_000_000_000, description: 'Price per unit in the smallest unit of the currency, such as '
                + '1250 for 12.50.' },
            currency: { type: 'string', path: 'base_price_money.currency', required: true, maxLength: 3,
              pattern: '^[A-Z]{3}$', description: 'The location\'s currency code, such as USD or GBP.' },
            note: { type: 'string', required: false, maxLength: 2000, description: 'A note about this item.' },
          } } },
      },
    },
    {
      name: 'invoice_draft_create', title: 'Draft an invoice for an order', effect: 'draft', method: 'POST',
      path: '/invoices',
      description: 'Create a draft invoice for an open order. A draft is not sent to the customer; the seller '
        + 'publishes it in Square. The amount due is the order\'s total. Returns the draft with its id.',
      input: {
        idempotency_key: idempotencyKey,
        location_id: squareId('body', true, 'The order\'s location id.', 'invoice.location_id'),
        order_id: squareId('body', true, 'Id of the open order to bill, from order_create or orders_search.',
          'invoice.order_id'),
        customer_id: squareId('body', true, 'Id of the customer who receives the invoice.',
          'invoice.primary_recipient.customer_id'),
        payment_requests: { type: 'array', in: 'body', path: 'invoice.payment_requests', required: true, minItems: 1,
          maxItems: 1, description: 'One payment request for the whole amount, with its due date.',
          items: { type: 'object', fixed: { request_type: 'BALANCE' }, properties: {
            due_date: { type: 'string', required: true, maxLength: 10, pattern: '^\\d{4}-\\d{2}-\\d{2}$',
              description: 'When payment is due, such as 2026-12-31.' },
          } } },
        delivery_method: { type: 'string', in: 'body', path: 'invoice.delivery_method', required: true, maxLength: 14,
          enum: ['EMAIL', 'SHARE_MANUALLY', 'SMS'],
          description: 'How Square sends the invoice once published: EMAIL, SMS, or SHARE_MANUALLY.' },
        title: { type: 'string', in: 'body', path: 'invoice.title', required: false, maxLength: 255,
          description: 'A title shown on the invoice.' },
        description: { type: 'string', in: 'body', path: 'invoice.description', required: false, maxLength: 65_536,
          description: 'A message shown on the invoice.' },
        accept_card: { type: 'boolean', in: 'body', path: 'invoice.accepted_payment_methods.card', required: true,
          description: 'Whether the customer may pay by card.' },
        accept_bank_account: { type: 'boolean', in: 'body', path: 'invoice.accepted_payment_methods.bank_account',
          required: false, description: 'Whether the customer may pay by bank transfer, where Square offers it.' },
      },
    },
  ],
  check: { operation: 'locations_list', arguments: {} },
} satisfies ApiAppDefinitionInput

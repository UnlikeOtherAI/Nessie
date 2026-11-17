import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * WooCommerce, through the store's own REST API v3
 * (https://woocommerce.github.io/woocommerce-rest-api-docs/). The store lives
 * at the person's own domain. They sign in with their WordPress user name and
 * a WordPress application password, sent with Basic authentication
 * (https://developer.wordpress.org/rest-api/using-the-rest-api/authentication/);
 * WordPress ignores the spaces it prints inside an application password, so
 * they are removed before sending.
 */

const id = (description: string): ApiAppPropertyInput => ({
  type: 'integer', in: 'path', required: true, minimum: 1, maximum: 9_007_199_254_740_991, description,
})
const page: ApiAppPropertyInput = {
  type: 'integer', in: 'query', required: false, minimum: 1, maximum: 10_000,
  description: 'Page of results to return, counted from 1.',
}
const perPage: ApiAppPropertyInput = {
  type: 'integer', in: 'query', required: false, minimum: 1, maximum: 100,
  description: 'How many results each page holds, 1 to 100. Defaults to 10.',
}
const search: ApiAppPropertyInput = {
  type: 'string', in: 'query', required: false, minLength: 1, maxLength: 200,
  description: 'Only results matching these words.',
}
const date = (description: string): ApiAppPropertyInput => ({
  type: 'string', in: 'query', required: false, maxLength: 30,
  pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}(Z|[+-]\\d{2}:\\d{2})?)?$', description,
})
const ORDER_STATUSES = 'any|pending|processing|on-hold|completed|cancelled|refunded|failed|trash|checkout-draft'

export const woocommerce = {
  slug: 'woocommerce',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000d',
  name: 'WooCommerce',
  vendor: 'Automattic',
  website: 'https://woocommerce.com',
  documentation: 'https://woocommerce.github.io/woocommerce-rest-api-docs/',
  categories: ['commerce'],
  listing: {
    shortDescription: 'Let your agents read WooCommerce orders, products and customers, and add order notes.',
    longDescription: 'Connect your WooCommerce store with its domain, your WordPress user name and an application '
      + 'password. Your agents can list and read orders with their notes, and look up products and customers. They '
      + 'can add a note to an order, private or sent to the customer, and each note is added only after you approve '
      + 'it. WooCommerce applies the permissions of the WordPress user you sign in as.',
    tags: ['online store', 'orders', 'ecommerce', 'products', 'wordpress'],
    aliases: ['woocommerce', 'woo', 'woo commerce', 'wordpress store'],
  },
  auth: {
    method: 'basic',
    username: { from: 'field', key: 'userName' },
    password: { from: 'credential', removeSpaces: true },
  },
  connectionFields: [
    { key: 'storeDomain', kind: 'store_domain', pattern: '^(?=.{4,253}$)[a-z0-9.-]+$', example: 'shop.example.com',
      required: true },
    { key: 'userName', kind: 'username', pattern: '^[^\\x00-\\x1f\\x7f:]{1,60}$', example: 'shop-admin', required: true },
  ],
  baseUrl: 'https://{storeDomain}/wp-json/wc/v3',
  operations: [
    {
      name: 'orders_list', title: 'List orders', effect: 'read', method: 'GET', path: '/orders',
      description: 'List the store\'s orders, newest first, with each order\'s number, status, total, customer, '
        + 'billing and shipping details, and items.',
      input: {
        status: { type: 'string', in: 'query', required: false, maxLength: 200,
          pattern: `^(${ORDER_STATUSES})(,(${ORDER_STATUSES}))*$`,
          description: 'Only these statuses, comma-separated: pending, processing, on-hold, completed, cancelled, '
            + 'refunded, failed, trash, checkout-draft, or any.' },
        customer: { type: 'integer', in: 'query', required: false, minimum: 0, maximum: 9_007_199_254_740_991,
          description: 'Only orders of this customer id.' },
        search,
        after: date('Only orders created after this time, such as 2026-11-01T00:00:00.'),
        before: date('Only orders created before this time.'),
        page, per_page: perPage,
      },
    },
    {
      name: 'order_get', title: 'Read an order', effect: 'read', method: 'GET', path: '/orders/{order_id}',
      description: 'Read one order with its status, totals, customer, billing and shipping addresses, items and '
        + 'payment method.',
      input: { order_id: id('Id of the order.') },
    },
    {
      name: 'order_notes_list', title: 'Read an order\'s notes', effect: 'read', method: 'GET',
      path: '/orders/{order_id}/notes',
      description: 'List the notes on an order, with each note\'s text, author, date and whether the customer was sent '
        + 'it.',
      input: {
        order_id: id('Id of the order.'),
        type: { type: 'string', in: 'query', required: false, maxLength: 8, enum: ['any', 'customer', 'internal'],
          description: 'any (the default), customer for notes sent to the customer, or internal for private notes.' },
      },
    },
    {
      name: 'products_list', title: 'List products', effect: 'read', method: 'GET', path: '/products',
      description: 'List the store\'s products with each one\'s name, SKU, price, stock and status.',
      input: {
        search,
        sku: { type: 'string', in: 'query', required: false, minLength: 1, maxLength: 100,
          description: 'Only the product with this SKU.' },
        status: { type: 'string', in: 'query', required: false, maxLength: 7,
          enum: ['any', 'draft', 'pending', 'private', 'publish'], description: 'Only products with this status.' },
        stock_status: { type: 'string', in: 'query', required: false, maxLength: 11,
          enum: ['instock', 'outofstock', 'onbackorder'], description: 'Only products with this stock status.' },
        page, per_page: perPage,
      },
    },
    {
      name: 'customers_list', title: 'List customers', effect: 'read', method: 'GET', path: '/customers',
      description: 'List the store\'s customers with each one\'s name, email, billing and shipping addresses.',
      input: {
        search,
        email: { type: 'string', in: 'query', required: false, maxLength: 254, pattern: '^[^\\s@]+@[^\\s@]+$',
          description: 'Only the customer with this email address.' },
        page, per_page: perPage,
      },
    },
    {
      name: 'order_note_add', title: 'Add a note to an order', effect: 'write', method: 'POST',
      path: '/orders/{order_id}/notes',
      description: 'Add a note to an order: a private note only the store staff see, or a note WooCommerce emails to '
        + 'the customer. The person is asked to approve each note first.',
      input: {
        order_id: id('Id of the order.'),
        note: { type: 'string', in: 'body', required: true, minLength: 1, maxLength: 10_000,
          description: 'Text of the note.' },
        customer_note: { type: 'boolean', in: 'body', required: true,
          description: 'true to send the note to the customer by email, false for a private note.' },
      },
    },
  ],
  check: { operation: 'orders_list', arguments: { per_page: 1 } },
} satisfies ApiAppDefinitionInput

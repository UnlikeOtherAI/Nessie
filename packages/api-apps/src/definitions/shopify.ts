import type { ApiAppDefinitionInput } from '../definition.js'
import type { ApiAppPropertyInput } from '../property.js'

/**
 * Shopify, through the GraphQL Admin API
 * (https://shopify.dev/docs/api/admin-graphql/latest), version 2026-10. A
 * store signs in with OAuth (authorization code grant,
 * https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/authorization-code-grant)
 * at `https://<store>.myshopify.com`, with the store's own Dev Dashboard app
 * until Nessie holds one; Shopify no longer lets a store create an
 * admin-created custom app with a pasted token.
 *
 * GraphQL takes any query in one field, so every operation fixes its query
 * in the definition and its inputs are only GraphQL variables: a read can
 * never become a mutation, and the one write is the one mutation it names.
 */

const first: ApiAppPropertyInput = {
  type: 'integer', in: 'body', path: 'variables.first', required: false, minimum: 1, maximum: 100,
  description: 'How many to return, 1 to 100. Defaults to 20.',
}
const after: ApiAppPropertyInput = {
  type: 'string', in: 'body', path: 'variables.after', required: false, minLength: 1, maxLength: 500,
  description: 'Cursor from the previous page\'s pageInfo.endCursor, to read the next page.',
}
const search = (example: string): ApiAppPropertyInput => ({
  type: 'string', in: 'body', path: 'variables.query', required: false, minLength: 1, maxLength: 500,
  description: `Shopify search syntax, such as ${example}.`,
})
const gid = (kind: string, description: string): ApiAppPropertyInput => ({
  type: 'string', in: 'body', path: 'variables.id', required: true, maxLength: 100,
  pattern: `^gid://shopify/${kind}/[0-9]{1,20}$`, description,
})

const MONEY = 'shopMoney { amount currencyCode }'
const PAGE = 'pageInfo { hasNextPage endCursor }'
const ORDER_SUMMARY = `id name createdAt displayFinancialStatus displayFulfillmentStatus note tags
  totalPriceSet { ${MONEY} } customer { id displayName email }`

export const shopify = {
  slug: 'shopify',
  catalogId: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000e',
  name: 'Shopify',
  vendor: 'Shopify',
  website: 'https://www.shopify.com',
  documentation: 'https://shopify.dev/docs/api/admin-graphql/latest',
  categories: ['commerce'],
  listing: {
    shortDescription: 'Let your agents read Shopify orders, products and customers, and update an order\'s note.',
    longDescription: 'Sign in to your Shopify store. Your agents can read the store\'s details, list and read orders, '
      + 'and look up products and customers. They can replace an order\'s note, and each change is made only after '
      + 'you approve it. Until Nessie has its own Shopify app, connect with an app your store creates in the Shopify '
      + 'Dev Dashboard.',
    tags: ['online store', 'orders', 'ecommerce', 'products'],
    aliases: ['shopify', 'shopify store', 'shopify admin'],
  },
  auth: {
    method: 'oauth2',
    authorizationUrl: 'https://{store}.myshopify.com/admin/oauth/authorize',
    tokenUrl: 'https://{store}.myshopify.com/admin/oauth/access_token',
    // Shopify reads one comma-separated scope list.
    scopes: ['read_orders,write_orders,read_products,read_customers'],
    clientSource: 'operator_or_instance',
  },
  connectionFields: [{
    key: 'store', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'your-store',
    required: true,
  }],
  baseUrl: 'https://{store}.myshopify.com/admin/api/2026-10',
  operations: [
    {
      name: 'shop_get', title: 'Read the store', effect: 'read', method: 'POST', path: '/graphql.json',
      description: 'Read the store this connection signed in to: its name, myshopify domain, contact email, currency '
        + 'and plan.',
      input: {},
      fixed: { body: { query: 'query { shop { name myshopifyDomain email currencyCode plan { displayName } } }' } },
    },
    {
      name: 'orders_list', title: 'List orders', effect: 'read', method: 'POST', path: '/graphql.json',
      description: 'List the store\'s orders, newest first, with each order\'s id, name (such as #1001), date, payment '
        + 'and fulfilment status, total, note, tags and customer. Returns pageInfo for the next page.',
      input: { first, after, query: search('"financial_status:paid created_at:>2026-11-01" or "email:jane@example.com"') },
      fixed: { body: { query: `query($first: Int = 20, $after: String, $query: String) {
  orders(first: $first, after: $after, query: $query, sortKey: PROCESSED_AT, reverse: true) {
    nodes { ${ORDER_SUMMARY} } ${PAGE} } }` } },
    },
    {
      name: 'order_get', title: 'Read an order', effect: 'read', method: 'POST', path: '/graphql.json',
      description: 'Read one order with its status, totals, note, tags, customer, shipping address and its first 50 '
        + 'line items.',
      input: { id: gid('Order', 'The order\'s id, such as gid://shopify/Order/1234567890, from orders_list.') },
      fixed: { body: { query: `query($id: ID!) { order(id: $id) { ${ORDER_SUMMARY}
  subtotalPriceSet { ${MONEY} } totalShippingPriceSet { ${MONEY} } totalTaxSet { ${MONEY} }
  shippingAddress { name address1 address2 city province zip country phone }
  lineItems(first: 50) { nodes { title sku quantity originalTotalSet { ${MONEY} } } } } }` } },
    },
    {
      name: 'products_list', title: 'List products', effect: 'read', method: 'POST', path: '/graphql.json',
      description: 'List the store\'s products with each one\'s id, title, status, vendor, type, total stock and '
        + 'price range. Returns pageInfo for the next page.',
      input: { first, after, query: search('"status:active" or "title:snowboard*"') },
      fixed: { body: { query: `query($first: Int = 20, $after: String, $query: String) {
  products(first: $first, after: $after, query: $query) {
    nodes { id title handle status vendor productType totalInventory
      priceRangeV2 { minVariantPrice { amount currencyCode } maxVariantPrice { amount currencyCode } } } ${PAGE} } }` } },
    },
    {
      name: 'customers_list', title: 'List customers', effect: 'read', method: 'POST', path: '/graphql.json',
      description: 'List the store\'s customers with each one\'s id, name, email, phone, number of orders and amount '
        + 'spent. Returns pageInfo for the next page.',
      input: { first, after, query: search('"email:jane@example.com" or "country:Czechia"') },
      fixed: { body: { query: `query($first: Int = 20, $after: String, $query: String) {
  customers(first: $first, after: $after, query: $query) {
    nodes { id displayName email phone numberOfOrders amountSpent { amount currencyCode } } ${PAGE} } }` } },
    },
    {
      name: 'order_note_update', title: 'Replace an order\'s note', effect: 'write', method: 'POST', path: '/graphql.json',
      description: 'Replace the note on an order with new text; the previous note is overwritten. The person is asked '
        + 'to approve each change first. Returns the order\'s new note and any errors Shopify reports.',
      input: {
        id: { type: 'string', in: 'body', path: 'variables.input.id', required: true, maxLength: 100,
          pattern: '^gid://shopify/Order/[0-9]{1,20}$',
          description: 'The order\'s id, such as gid://shopify/Order/1234567890, from orders_list.' },
        note: { type: 'string', in: 'body', path: 'variables.input.note', required: true, minLength: 0, maxLength: 5000,
          description: 'The new note for the order. To keep the old text, include it.' },
      },
      fixed: { body: { query: `mutation($input: OrderInput!) {
  orderUpdate(input: $input) { order { id name note } userErrors { field message } } }` } },
    },
  ],
  check: { operation: 'shop_get', arguments: {} },
} satisfies ApiAppDefinitionInput

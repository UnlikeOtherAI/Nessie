import { z } from 'zod/v4'
import type { FirstPartyCall } from '../first-party-providers.js'
import { stripeRequest } from './stripe-request.js'
import { stripeDiscoveryOperations } from './stripe-discovery.js'
export { stripeKeyMode } from './stripe-request.js'
import { operation, type ProviderOperation } from './provider-operation.js'

const stripeId = z.string().regex(/^[a-zA-Z0-9_]{1,255}$/)
const currency = z.string().regex(/^[a-z]{3}$/)
const amount = z.number().int().min(1).max(99_999_999)
// Stripe accepts a zero unit amount for free prices; payments and refunds still need a positive amount.
const unitAmount = z.number().int().min(0).max(99_999_999)
const text = z.string().min(1).max(500)
const retryKey = z.string().regex(/^[a-zA-Z0-9_-]{8,200}$/)
  .describe('Unique key for this change. Reuse the same key and arguments if the outcome is uncertain.')
const fields = {
  account: ['id', 'country', 'default_currency', 'charges_enabled', 'payouts_enabled'],
  customers: ['id', 'deleted', 'created', 'name', 'email', 'description', 'currency', 'balance', 'delinquent'],
  products: ['id', 'name', 'active', 'description', 'default_price'],
  prices: ['id', 'active', 'product', 'currency', 'unit_amount', 'recurring', 'type', 'nickname'],
  invoices: ['id', 'created', 'customer', 'status', 'currency', 'amount_due', 'amount_paid', 'amount_remaining', 'total', 'number',
    'description', 'due_date'],
  invoiceitems: ['id', 'customer', 'invoice', 'amount', 'currency', 'description'],
  subscriptions: ['id', 'created', 'customer', 'status', 'cancel_at_period_end', 'canceled_at', 'latest_invoice', 'currency'],
  payment_intents: ['id', 'created', 'status', 'amount', 'amount_received', 'currency', 'customer', 'description', 'latest_charge'],
  refunds: ['id', 'status', 'amount', 'currency', 'charge', 'payment_intent', 'reason'],
  charges: ['id', 'created', 'status', 'amount', 'currency', 'customer', 'payment_intent', 'paid', 'refunded', 'amount_refunded',
    'failure_message'],
  payouts: ['id', 'status', 'amount', 'currency', 'arrival_date', 'description'],
} as const
type Resource = keyof typeof fields
type Form = Record<string, string | number | boolean>
const pick = (row: unknown, keys: readonly string[]) => Object.fromEntries(
  Object.entries(row ?? {}).filter(([key]) => keys.includes(key)),
)

async function send(c: FirstPartyCall, resource: Resource, suffix: string, method: 'GET' | 'POST' | 'DELETE',
  body?: Form, idempotencyKey?: string) {
  const result = await stripeRequest(c, { url: `https://api.stripe.com/v1/${resource}${suffix}`,
    method, body, bodyFormat: 'form', idempotencyKey })
  if (!result.success) return result
  // Stripe objects may contain client secrets and signed links. Project only the documented summary fields.
  const value = JSON.parse(result.output)
  if (!value || typeof value !== 'object') return { success: false, output: 'Stripe returned an unexpected response.' }
  const output = value.object === 'list' && Array.isArray(value.data)
    ? { has_more: value.has_more, data: value.data.map((row: unknown) => pick(row, fields[resource])) }
    : pick(value, fields[resource])
  return { success: true, output: JSON.stringify(output) }
}

const subscriptionStatus = z.enum(['all', 'active', 'canceled', 'ended', 'incomplete', 'incomplete_expired', 'past_due', 'paused', 'trialing', 'unpaid'])
const unixTime = z.number().int().min(0).max(4_102_444_800)
const pagination = { limit: z.number().int().min(1).max(100).default(25), starting_after: stripeId.optional(),
  created_gte: unixTime.optional().describe('Only records created at or after this Unix time.'),
  created_lte: unixTime.optional().describe('Only records created at or before this Unix time.') }
type ListArgs = { limit: number; starting_after?: string; created_gte?: number; created_lte?: number
  status?: string; customer?: string; email?: string; product?: string }
const listQuery = (a: ListArgs) => '?' + new URLSearchParams({
  limit: String(a.limit),
  ...(a.starting_after ? { starting_after: a.starting_after } : {}),
  ...(a.created_gte !== undefined ? { 'created[gte]': String(a.created_gte) } : {}),
  ...(a.created_lte !== undefined ? { 'created[lte]': String(a.created_lte) } : {}),
  ...(a.status ? { status: a.status } : {}),
  ...(a.customer ? { customer: a.customer } : {}),
  ...(a.email ? { email: a.email } : {}),
  ...(a.product ? { product: a.product } : {}),
})
// Stripe documents these filters on each list endpoint; every other list takes pagination and creation time only.
const listFilters: Partial<Record<Resource, z.ZodRawShape>> = {
  customers: { email: z.email().max(512).optional().describe('Exact, case-sensitive email address.') },
  invoices: { customer: stripeId.optional(), status: z.enum(['draft', 'open', 'paid', 'uncollectible', 'void']).optional() },
  payment_intents: { customer: stripeId.optional() },
  subscriptions: { customer: stripeId.optional(), status: subscriptionStatus.optional() },
  charges: { customer: stripeId.optional() },
  invoiceitems: { customer: stripeId.optional() },
  prices: { product: stripeId.optional() },
}
const reads = (Object.keys(fields) as Resource[]).filter(r => r !== 'account').flatMap(resource => [
  operation(`${resource}_list`, `List Stripe ${resource}`, resource === 'subscriptions'
    ? 'List subscriptions. Stripe omits canceled ones unless status is all or canceled. Follow has_more with starting_after.'
    : 'Read one page. If has_more is true, pass the last ID as starting_after.', 'read',
  { ...pagination, ...listFilters[resource] }, (a, c) => send(c, resource, listQuery(a as ListArgs), 'GET')),
  operation(`${resource}_get`, `Read Stripe ${resource} record`, 'Retrieve one Stripe record by ID.', 'read',
    { id: stripeId }, (a, c) => send(c, resource, `/${a.id}`, 'GET')),
])

/** Route and form field names are supplied by this table, never by the caller. */
function post<S extends z.ZodRawShape>(
  resource: Resource, action: string, description: string, shape: S,
  path: (values: z.infer<z.ZodObject<S>>) => string,
  form: (values: z.infer<z.ZodObject<S>>) => Form,
): ProviderOperation {
  // Keep the retry identity outside the submitted form.
  return operation(`${resource}_${action}`, `Stripe ${resource}: ${action}`, description, 'write',
    { idempotencyKey: retryKey, values: z.strictObject(shape) }, (a, c) =>
      send(c, resource, path(a.values), 'POST', form(a.values), a.idempotencyKey))
}
const invoiceActions = {
  finalize: 'Finalize the sandbox draft invoice.',
  void: 'Permanently void the sandbox invoice.',
  pay: 'Simulate payment of the sandbox invoice with its payment method.',
  send: 'Simulate sending the invoice. Stripe emits invoice.sent in test mode without delivering an email.',
} as const
const root = () => ''
const byId = (a: { id: string }) => `/${a.id}`
const details = { name: text.optional(), description: text.optional() }
const customerFields = { ...details, email: z.email().max(254).optional() }
const present = (values: Record<string, string | number | boolean | undefined>): Form =>
  Object.fromEntries(Object.entries(values)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined))

export const stripeOperations = [
  ...stripeDiscoveryOperations,
  operation('account_get', 'Read Stripe account', 'Identify the account associated with this API key.', 'read', {},
    (_, c) => send(c, 'account', '', 'GET')),
  ...reads,
  post('customers', 'create', 'Create a customer.', customerFields, root, present),
  post('customers', 'update', 'Update the supplied customer details.', { id: stripeId, ...customerFields }, byId, ({ id: _, ...v }) => present(v)),
  post('products', 'create', 'Create a catalogue product.', { name: text, description: text.optional() }, root, present),
  post('products', 'update', 'Rename, edit or archive a product.', { id: stripeId, ...details, active: z.boolean().optional() }, byId, ({ id: _, ...v }) => present(v)),
  post('prices', 'create', 'Create a one-time or recurring price in minor currency units.', {
    product: stripeId, currency, unit_amount: unitAmount, interval: z.enum(['day', 'week', 'month', 'year']).optional(),
  }, root, ({ interval, ...v }) => present({ ...v, 'recurring[interval]': interval })),
  post('prices', 'update', 'Change a price nickname or whether it is active.', { id: stripeId, nickname: text.optional(), active: z.boolean().optional() },
    byId, ({ id: _, ...v }) => present(v)),
  post('invoices', 'create', 'Create a draft invoice for a customer.', { customer: stripeId, description: text.optional() },
    root, v => present({ ...v, auto_advance: false })),
  post('invoiceitems', 'create', 'Add a line to a specific draft invoice. Amount is in minor currency units.',
    { customer: stripeId, invoice: stripeId, currency, amount, description: text }, root, present),
  ...(['finalize', 'void', 'pay', 'send'] as const).map(action => post('invoices', action,
    invoiceActions[action],
    { id: stripeId }, a => `/${a.id}/${action}`, () => ({}))),
  post('subscriptions', 'create', 'Subscribe a customer to a recurring price. Stripe may bill the customer immediately.',
    { customer: stripeId, price: stripeId, quantity: z.number().int().min(1).max(10000).default(1) }, root,
    a => ({ customer: a.customer, 'items[0][price]': a.price, 'items[0][quantity]': a.quantity })),
  post('subscriptions', 'update', 'Schedule or reverse cancellation at the end of the current billing period.',
    { id: stripeId, cancel_at_period_end: z.boolean() }, byId, a => ({ cancel_at_period_end: a.cancel_at_period_end })),
  post('payment_intents', 'create', 'Create an unconfirmed payment intent. Amount is in minor currency units.',
    { amount, currency, customer: stripeId.optional(), description: text.optional(),
      capture_method: z.enum(['automatic_async', 'automatic', 'manual']).optional().describe('Choose manual to authorize now and capture later.'),
    }, root, v => present({ ...v, 'automatic_payment_methods[enabled]': true, 'automatic_payment_methods[allow_redirects]': 'never' })),
  post('payment_intents', 'confirm', 'Confirm a sandbox intent with a saved payment method. Intents from payment_intents_create work. An intent created elsewhere with redirect payment methods enabled fails, because confirming it needs a return URL.',
    { id: stripeId, payment_method: stripeId }, a => `/${a.id}/confirm`, a => ({ payment_method: a.payment_method })),
  post('payment_intents', 'capture', 'Capture an authorized sandbox payment, optionally for a smaller amount.',
    { id: stripeId, amount_to_capture: amount.optional() }, a => `/${a.id}/capture`, a => present({ amount_to_capture: a.amount_to_capture })),
  post('payment_intents', 'cancel', 'Cancel a payment intent in a cancellable state.',
    { id: stripeId }, a => `/${a.id}/cancel`, () => ({})),
  post('refunds', 'create', 'Issue a full refund of a payment intent, or specify an amount in minor currency units for a partial refund.',
    { payment_intent: stripeId, amount: amount.optional(), reason: z.enum(['duplicate', 'fraudulent', 'requested_by_customer']).optional() }, root, present),
]

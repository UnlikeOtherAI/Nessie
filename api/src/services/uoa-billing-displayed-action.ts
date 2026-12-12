import { BILLING_CONTEXT_MAX_LENGTH, type BillingModeBoundAction } from '@unlikeotherai/billing-statement-protocol'
import { invalidUoaBillingResponse, UoaBillingError } from './uoa-billing-client.js'

export type DisplayedBillingAction = BillingModeBoundAction

const validContext = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= BILLING_CONTEXT_MAX_LENGTH

/** Validate the source binding separately from the fixed action's subject and selector fields. */
export const unboundBillingActionBody = (
  body: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const { billing_context: binding, ...unbound } = body
  if (binding !== undefined && !validContext(binding)) return invalidUoaBillingResponse('an invalid action binding')
  return unbound
}

/**
 * Current actions establish availability, never a replacement financial context.
 * An old unbound click stays unbound so UOA can refuse it after a mode change.
 */
export const displayedBillingActionBody = (
  currentBody: Readonly<Record<string, unknown>>,
  displayed: DisplayedBillingAction,
): Record<string, unknown> => {
  const binding = displayed.billing_context
  if (binding !== undefined && !validContext(binding)) {
    throw new UoaBillingError('BILLING_CONTEXT_INVALID', 'Refresh billing details before trying this action again.', 400)
  }
  const body = unboundBillingActionBody(currentBody)
  return binding === undefined ? body : { ...body, billing_context: binding }
}

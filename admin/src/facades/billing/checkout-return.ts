export const UOA_BILLING_CHECKOUT_RETURN_PARAMETER = 'uoa_billing'

export type UoaBillingCheckoutReturn =
  | 'checkout_complete'
  | 'checkout_cancelled'

const checkoutReturnValues: ReadonlySet<string> = new Set([
  'checkout_complete',
  'checkout_cancelled',
])

/**
 * A number's monthly subscription checkout (UOA's recurring add-on) returns with one of these. It is its own
 * kind: the payment it belongs to is a phone number's, finished on Phone numbers, never the credit top-up page.
 */
export type UoaRecurringAddonReturn = 'recurring_addon_success' | 'recurring_addon_cancel'
const recurringAddonReturnValues: ReadonlySet<string> = new Set(['recurring_addon_success', 'recurring_addon_cancel'])

export const parseUoaRecurringAddonReturn = (value: string | null | undefined): UoaRecurringAddonReturn | null =>
  value && recurringAddonReturnValues.has(value) ? value as UoaRecurringAddonReturn : null

export const readUoaRecurringAddonReturn = (search: string): UoaRecurringAddonReturn | null => {
  const values = new URLSearchParams(search).getAll(UOA_BILLING_CHECKOUT_RETURN_PARAMETER)
  return values.length === 1 ? parseUoaRecurringAddonReturn(values[0]) : null
}

const normaliseSearch = (search: string): string => {
  if (!search) return ''
  return search.startsWith('?') ? search : `?${search}`
}

export const parseUoaBillingCheckoutReturn = (
  value: string | null | undefined,
): UoaBillingCheckoutReturn | null =>
  value && checkoutReturnValues.has(value)
    ? value as UoaBillingCheckoutReturn
    : null

export const readUoaBillingCheckoutReturn = (
  search: string,
): UoaBillingCheckoutReturn | null => {
  const values = new URLSearchParams(search).getAll(
    UOA_BILLING_CHECKOUT_RETURN_PARAMETER,
  )
  if (values.length !== 1) return null
  return parseUoaBillingCheckoutReturn(values[0])
}

// A notification destination is an explicit user action and must win over the
// ordinary root landing redirect (including a billing-return hint).
export const resolveRootLandingPath = (
  search: string,
  pendingPushPath: string | null = null,
): string =>
  pendingPushPath
    ?? (readUoaBillingCheckoutReturn(search)
      ? `/admin/billing${normaliseSearch(search)}`
      : readUoaRecurringAddonReturn(search)
        ? `/admin/phone-numbers${normaliseSearch(search)}`
        : '/channels')

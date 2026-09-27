export const UOA_BILLING_CHECKOUT_RETURN_PARAMETER = 'uoa_billing'

export type UoaBillingCheckoutReturn =
  | 'checkout_complete'
  | 'checkout_cancelled'

const checkoutReturnValues: ReadonlySet<string> = new Set([
  'checkout_complete',
  'checkout_cancelled',
])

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
      : '/channels')

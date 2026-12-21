import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'
import { useTabParam } from '../../../navigation/useTabParam'
import { useSmsDirectory, useSmsStatus } from '../../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useEffect } from 'react'
import { useConsumedIntents } from '../../../navigation/intent'
import { parseUoaRecurringAddonReturn, UOA_BILLING_CHECKOUT_RETURN_PARAMETER } from '../../../facades/billing/checkout-return'
import { smsHeldPaymentPath } from '../../../facades/sms/payment-return'

const tabs = ['numbers', 'applications', 'calls'] as const
const checkoutIntent = [UOA_BILLING_CHECKOUT_RETURN_PARAMETER] as const

export function useNumbersHome() {
  const { t, i18n } = useTranslation('sms')
  const navigate = useOpenRoute()
  const status = useSmsStatus()
  const [tab, setTab] = useTabParam('tab', tabs, 'numbers')
  const canManage = useIsOrganizationAdmin()
  const configured = status.data?.configured
  // Back from a number's subscription checkout, paid or not: continue its payment where it was left.
  const checkoutReturn = useConsumedIntents(checkoutIntent)
  const returned = parseUoaRecurringAddonReturn(checkoutReturn.values.uoa_billing) !== null
  // Monthly usage has its own manager check. It does not need the provider's
  // inventory, except when we must resume a subscription checkout.
  const directory = useSmsDirectory(undefined, tab !== 'calls' || returned)
  const numbers = directory.data?.numbers
  useEffect(() => {
    // After the intent's own strip of the address has committed, so it cannot replace this move.
    if (!returned || !numbers || checkoutReturn.pending) return
    const path = smsHeldPaymentPath(numbers)
    if (path) void navigate(path, { replace: true })
    // Once per return: the serial marks the arrival, and the directory is read only to find its payment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutReturn.serial, checkoutReturn.pending, returned, Boolean(numbers)])
  return { t, i18n, navigate, status, tabs, tab, setTab, canManage, configured, directory }
}

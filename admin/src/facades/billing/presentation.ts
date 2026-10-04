import { useTranslation } from 'react-i18next'
import {
  BILLING_CUSTOMER_LOCALES,
  type BillingCustomerLocale,
} from '@unlikeotherai/billing-statement-protocol'
import { DEFAULT_LANGUAGE, isLanguage } from '../../i18n/languages'

export const selectedBillingLocale = (value: string): BillingCustomerLocale => {
  if (isLanguage(value) && BILLING_CUSTOMER_LOCALES.includes(value)) return value
  return DEFAULT_LANGUAGE
}

export const useBillingLocale = (): BillingCustomerLocale => {
  const { i18n } = useTranslation()
  return selectedBillingLocale(i18n.resolvedLanguage ?? i18n.language)
}

export const billingApiUrl = (
  path: string,
  locale: BillingCustomerLocale,
): string => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ locale })}`

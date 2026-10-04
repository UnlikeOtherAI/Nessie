import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  BILLING_CUSTOMER_LOCALES,
  type BillingCustomerLocale,
} from '@unlikeotherai/billing-statement-protocol'
import { DEFAULT_LANGUAGE, isLanguage } from '../../i18n/languages'

/** Built-in unit identifiers are structural data; custom units keep their name. */
export const billingUsageUnitLabel = (unit: string, t: TFunction<'billing'>): string => {
  switch (unit) {
    case 'tokens': return t('details.units.tokens')
    case 'requests': return t('details.units.requests')
    case 'seconds': return t('details.units.seconds')
    case 'images': return t('details.units.images')
    case 'characters': return t('details.units.characters')
    case 'test_runs': return t('details.units.test_runs')
    default: return unit
  }
}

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

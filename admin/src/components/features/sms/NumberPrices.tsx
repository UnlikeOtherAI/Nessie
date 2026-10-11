import { useTranslation } from 'react-i18next'
import type { SmsFinalQuote } from '../../../facades/sms/contracts'
import { smsPriceAmount } from '../../../facades/sms/display'

/** The billing authority's final monthly amount and how texts are charged; nothing Nessie computes. */
export const NumberPrices = ({ monthly, expired, quotation }: {
  monthly: SmsFinalQuote | null; expired: boolean; quotation: 'available' | 'unavailable' | undefined
}) => {
  const { t, i18n } = useTranslation('sms')
  if (quotation === 'unavailable') return <p role="status">{t('quotationUnavailable')}</p>
  if (!monthly) return <p role="status">{t('pricingUnavailable')}</p>
  if (expired) return <p role="status">{t('quoteExpired')}</p>
  return <div className="grid gap-1" aria-live="polite">
    <p className="font-medium">{t('monthlyFinalPrice', {
      currency: monthly.currency, price: smsPriceAmount(monthly.amount, i18n.resolvedLanguage),
    })}</p>
    <p className="text-sm text-[color:var(--tx2)]">{t('smsPerMessage')}</p>
  </div>
}

import { useTranslation } from 'react-i18next'
import type { SmsFinalQuote } from '../../../facades/sms/contracts'
import { smsCountryName, smsPriceAmount } from '../../../facades/sms/display'
import { smsReviewEnabled } from '../../../lib/sms-review'

/** Render only the billing authority's final decimal amounts. */
export const NumberPrices = ({ monthly, messages, expired, onRefresh, busy }: {
  monthly: SmsFinalQuote | null; messages: SmsFinalQuote[]; expired: boolean
  onRefresh: () => void; busy: boolean
}) => {
  const { t, i18n } = useTranslation('sms')
  const locale = i18n.resolvedLanguage
  return <div className="grid gap-3" aria-live="polite">
    <p className="font-medium">{t('individualNumberCharge')}</p>
    <p className="text-sm">{t('prepaidMessages')}</p>
    {smsReviewEnabled && monthly && !expired && <p className="text-xs text-[color:var(--tx2)]">{t('sampleData')}</p>}
    {monthly && !expired ? <>
      <p className="font-medium">{t('monthlyFinalPrice', {
        currency: monthly.currency, price: smsPriceAmount(monthly.amount, locale),
      })}</p>
      {messages.map((quote) => <p key={quote.id} className="text-sm">{t('messageFinalPrice', {
        currency: quote.currency, price: smsPriceAmount(quote.amount, locale),
        country: smsCountryName(quote.country, locale), direction: t('quoteDirection.' + quote.direction),
      })}{quote.carrier ? ' · ' + quote.carrier : ''}</p>)}
      <p className="text-sm text-[color:var(--tx2)]">{t('regionalMessageRates')}</p>
      <p className="text-xs text-[color:var(--tx2)]">{t('quoteValidUntil', {
        time: new Date(monthly.expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
      })}</p>
    </> : <p role="status">{t(expired ? 'quoteExpired' : 'pricingUnavailable')}</p>}
    <div><button className="admin-button admin-button-secondary" type="button" disabled={busy}
      onClick={onRefresh}>{t('refreshPrices')}</button></div>
  </div>
}

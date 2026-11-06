import type { ExecutorSubscription } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { formatDateTime } from '../../../i18n/formatters'
import { Section } from '../../shared/PageBody'

/** Every window is the provider's own remaining allowance, never an inferred token budget. */
export const ComputerSubscriptions = ({ subscriptions, computerLabel }: {
  subscriptions: ExecutorSubscription[]; computerLabel: string
}) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  return (
    <Section title={t('subscriptions.title')}>
      <p className="text-sm text-[color:var(--tx2)]">{t('subscriptions.hint')}</p>
      {!subscriptions.length ? <p>{t('subscriptions.waiting')}</p> : (
        <div className="grid gap-6 sm:grid-cols-2">
          {subscriptions.map((subscription) => (
            <div className="grid content-start gap-2" key={subscription.provider}>
              <h3 className="text-base font-semibold">{t(`subscriptions.program.${subscription.provider}`)}</h3>
              {subscription.account ? <p className="break-all text-sm">{subscription.account}</p> : null}
              {subscription.plan ? <p className="text-sm text-[color:var(--tx2)]">{subscription.plan}</p> : null}
              {subscription.status !== 'ready' ? <p>{t(`subscriptions.status.${subscription.status}`, { computer: computerLabel,
                program: t(`subscriptions.program.${subscription.provider}`) })}</p> : null}
              {subscription.windows.map((window) => (
                <div className="grid gap-1" key={window.id}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span>{t(`subscriptions.window.${window.kind}`)}
                      {window.kind === 'other' ? ` · ${window.id}` : ''}</span>
                    <strong>{t('subscriptions.remaining', { value: Math.round(window.remainingPercent) })}</strong>
                  </div>
                  <meter aria-label={t(`subscriptions.window.${window.kind}`)} className="h-3 w-full" max={100}
                    min={0} value={window.remainingPercent} />
                  {window.resetsAt ? <p className="text-xs text-[color:var(--tx3)]">
                    {t('subscriptions.resets', { time: formatDateTime(window.resetsAt, locale) })}
                  </p> : null}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </Section>
  )
}

import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SMS_PROVIDER_SETTINGS } from '@nessie/schemas'
import { useSmsStatus } from '../../../facades/sms/hooks'
import { EmptyState } from '../../shared/EmptyState'
import { QueryState } from '../../shared/QueryState'

/** Where the server's own setup guide lives, for whoever runs the server; the repository is theirs. */
const SETUP_GUIDE = 'docs/deployment/configuration.md'

/**
 * Nothing about phone numbers can be shown or started until the server has its SMS provider, so
 * every SMS screen asks first and settles at once. Instance operators learn what is
 * missing and exactly which settings; client administrators and teams only learn that SMS is not set up here,
 * because the server's settings are not a team's business.
 */
export const SmsAvailability = ({ audience, children }: {
  audience: 'organisation' | 'team'; children: () => ReactNode
}) => {
  const isOperator = useIsSuperAdmin()
  const { t } = useTranslation('sms')
  const status = useSmsStatus()
  return <QueryState query={status} errorLabel={t('loadFailed')} loadingLabel={t('loading')}>
    {() => status.data?.configured ? children() : <div data-testid="sms-not-configured">
      {audience === 'team' || !isOperator ? <EmptyState>{t(audience === 'team' ? 'notConfigured.team' : 'notConfigured.client')}</EmptyState>
        : <EmptyState title={t('notConfigured.title')}>
          <p>{t('notConfigured.body')}</p>
          <p className="mt-3">{t('notConfigured.settingsLead')}</p>
          <ul className="mt-1 grid gap-1" aria-label={t('notConfigured.settingsLabel')}>
            {Object.values(SMS_PROVIDER_SETTINGS).map((name) => <li key={name}>
              <code className="text-[color:var(--tx)]">{name}</code></li>)}
          </ul>
          <p className="mt-3">{t('notConfigured.guide', { path: SETUP_GUIDE })}</p>
        </EmptyState>}
    </div>}
  </QueryState>
}

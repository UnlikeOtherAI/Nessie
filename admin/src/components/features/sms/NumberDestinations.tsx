import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { DataTable } from '../../shared/DataTable'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'

export const NumberDestinations = ({ number }: { number: SmsNumber }) => {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  return <>
    <Section title={t('destinations')} description={t('destinationExplanation')}>
      <DataTable expandable={false} label={t('destinations')} rows={number.destinations} rowKey={(row) => row.country}
        columns={[
          { key: 'country', header: t('destination'), render: (row) => <div>{row.name}
            <p className="text-xs text-[color:var(--tx2)]">{t(`twoWay.${row.twoWay}`)}</p></div> },
          { key: 'provider', header: t('providerStatus'), render: (row) => <SmsStatus status={row.providerState} /> },
          { key: 'allow', header: t('nessiePermission'), render: (row) => <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" aria-label={t('allowDestination', { country: row.name })}
              checked={row.enabled} disabled={row.providerState !== 'ready' || !number.canManage || action.isPending}
              onChange={(event) => action.mutate({ path: 'numbers/' + number.id + '/destinations',
                body: { country: row.country, enabled: event.target.checked, revision: number.revision } })} />
            {t(row.enabled ? 'allowed' : 'blocked')}
          </label> },
        ]} />
      <SmsError error={action.error} />
    </Section>
    <Section title={t('providerPermissions')} description={t('geoConsoleOnly')}>
      <a className="text-sm text-[color:var(--lnk)]" href="https://www.twilio.com/docs/messaging/guides/sms-geo-permissions"
        target="_blank" rel="noreferrer">{t('geoInstructions')}</a>
      <p className="text-sm">{t('foreignInbound')}</p>
    </Section>
  </>
}

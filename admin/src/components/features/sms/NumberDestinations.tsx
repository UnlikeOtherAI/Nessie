import { smsCountryName } from '../../../facades/sms/display'
import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { DataTable } from '../../shared/DataTable'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'

export const NumberDestinations = ({ number }: { number: SmsNumber }) => {
  const isOperator = useIsSuperAdmin()
  const { t, i18n } = useTranslation('sms')
  const action = useSmsAction()
  return <>
    <Section title={t('destinations')} description={t('destinationExplanation')}>
      <p className="text-sm">{number.name} · {number.number} · {number.businessName}</p>
      <DataTable layout="fixed" expandable={false} label={t('destinations')}
        rows={number.destinations} rowKey={(row) => row.country}
        columns={[
          { key: 'country', header: t('destination'), render: (row) => <div className="grid gap-2 break-words">{smsCountryName(row.country, i18n.resolvedLanguage)}
            <div><SmsStatus status={row.providerState} /></div>
            <p className="text-xs text-[color:var(--tx2)]">{t(`twoWay.${row.twoWay}`)}</p></div> },
          { key: 'allow', header: t('nessiePermission'), width: '8rem', render: (row) => <label
            className="flex min-h-11 items-center gap-2">
            <input type="checkbox" aria-label={t('allowDestination', { country: smsCountryName(row.country, i18n.resolvedLanguage) })}
              checked={row.enabled} disabled={(!row.enabled && row.providerState !== 'ready')
                || !number.canManage || action.isPending}
              onChange={(event) => action.mutate({ path: 'numbers/' + number.id + '/destinations',
                body: { country: row.country, enabled: event.target.checked, revision: number.revision } })} />
            {t('allowSending')}
          </label> },
        ]} />
      <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
    </Section>
    {isOperator && <Section title={t('providerPermissions')} description={t('geoConsoleOnly')}>
      <a className="text-sm text-[color:var(--lnk)]" href="https://www.twilio.com/docs/messaging/guides/sms-geo-permissions"
        target="_blank" rel="noreferrer">{t('geoInstructions')}</a>
      <p className="text-sm">{t('foreignInbound')}</p>
    </Section>}
  </>
}

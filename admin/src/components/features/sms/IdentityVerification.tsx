import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsApplication } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'
import { smsReviewEnabled } from '../../../lib/sms-review'

/** The backend supplies an opaque, short-lived handoff. No credentials or identity bytes enter the form. */
export const IdentityVerification = ({ application }: { application: SmsApplication }) => {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  const verification = application.verification
  const startable = ['required', 'expired', 'failed'].includes(verification.state)
  const active = verification.state === 'waiting' && verification.url
  return <Section title={t('verifyIdentity')} description={t('verificationExplanation')}>
    <div><SmsStatus status={verification.state} /></div>
    {smsReviewEnabled && !['not-required', 'verified'].includes(verification.state)
      && <p className="text-sm">{t('verification.mock')}</p>}
    {verification.state === 'expired' ? <p>{t('verification.expired')}</p> : <p className="text-sm">{verification.detail}</p>}
    {['required', 'waiting'].includes(verification.state) && <ol className="grid list-decimal gap-3 pl-5 text-sm">
      <li>{t('verification.prepare')}</li>
      <li>{t('verification.open')}</li>
      <li>{t('verification.complete')}</li>
      <li>{t('verification.return')}</li>
    </ol>}
    {active && <div className="flex flex-wrap items-start gap-6">
      <div className="grid gap-3">
        <a className="admin-button admin-button-primary" href={verification.url ?? undefined}
          target="_blank" rel="noreferrer noopener">{t('openThisDevice')}</a>
        <p className="text-sm text-[color:var(--tx2)]">{t('verification.expires', {
          time: verification.expiresAt ? new Date(verification.expiresAt).toLocaleTimeString() : '',
        })}</p>
      </div>
      {verification.qrImage && <img src={verification.qrImage} width={200} height={200}
        alt={t('verification.qrAlt')} className="shrink-0" />}
    </div>}
    {startable && <div><button className="admin-button admin-button-primary" disabled={action.isPending}
      onClick={() => action.mutate({ path: 'applications/' + application.id + '/verification',
        body: { revision: application.revision } })} type="button">
      {t(verification.state === 'required' ? 'startVerification' : 'restartVerification')}
    </button></div>}
    {verification.state === 'unavailable' && <p>{t('verification.unavailable')}</p>}
    {['waiting', 'submitted'].includes(verification.state) && <div>
      <button className="admin-button admin-button-secondary" disabled={action.isPending}
        onClick={() => action.mutate({ path: 'applications/' + application.id + '/refresh' })} type="button">
        {t('checkStatus')}
      </button>
    </div>}
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
  </Section>
}

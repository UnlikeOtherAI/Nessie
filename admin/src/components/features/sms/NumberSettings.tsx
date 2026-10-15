import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { smsCountryName } from '../../../facades/sms/display'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { Dialog } from '../../shared/Dialog'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { SmsError } from './SmsPage'
import { smsReviewEnabled } from '../../../lib/sms-review'

/** A number's human details and lifecycle. Provider configuration belongs to automatic setup. */
export const NumberSettings = ({ number }: { number: SmsNumber }) => {
  const { t, i18n } = useTranslation('sms')
  const [name, setName] = useState(number.name === number.number ? '' : number.name)
  const [description, setDescription] = useState(number.description)
  const [editing, setEditing] = useState(false)
  const [release, setRelease] = useState(false)
  const action = useSmsAction()
  const [releaseKey] = useState(() => crypto.randomUUID())
  const busy = action.isPending || Boolean(number.operation
    && ['pending', 'dispatching', 'uncertain', 'reserved', 'awaiting_payment',
      'acquisition_billing_pending', 'released_billing_pending', 'payment_cancellation_pending'].includes(number.operation.state))
  return <>
    <Section title={t('numberDetails')}>
      {number.name !== number.number && <p>{number.number}</p>}
      <p>{smsCountryName(number.country, i18n.resolvedLanguage)} · {t('mobileSms')}</p>
      <p>{t('legalBusiness')}: {number.businessName}</p>
      {number.description && <p>{number.description}</p>}
      <div><button type="button" className="admin-button admin-button-secondary" disabled={!number.canManage || busy}
        onClick={() => {
          setName(number.name === number.number ? '' : number.name)
          setDescription(number.description); action.reset(); setEditing(true)
        }}>{t('editNumber')}</button></div>
    </Section>
    <Section title={t('internationalSms')}><p><Trans ns="sms" i18nKey="internationalSupport"
      components={{ support: <a href="mailto:support@nessie.works" className="text-[color:var(--lnk)] hover:underline" /> }} />
    </p></Section>
    <Section title={t('numberLifecycle')} description={t('releaseExplanation')}>
      <div className="flex flex-wrap gap-3">
        <button className="admin-button admin-button-secondary" disabled={!number.canManage || busy || number.status === 'unacquired'}
          onClick={() => action.mutate({ path: 'numbers/' + number.id + '/pause',
            body: { paused: number.status !== 'paused', revision: number.revision } })} type="button">
          {t(number.status === 'paused' ? 'resumeSending' : 'pauseSending')}
        </button>
        <button className="admin-button admin-button-secondary" disabled={!number.canManage || busy || number.status === 'unacquired'}
          onClick={() => setRelease(true)} type="button">{t('releaseNumber')}</button>
      </div>
      {!editing && <SmsError error={smsErrorMessage(action.error)} />}
    </Section>
    <Dialog open={editing} title={t('editNumber')} onClose={() => setEditing(false)} dismissDisabled={action.isPending}>
      <form className="grid gap-5" onSubmit={(event) => {
        event.preventDefault()
        action.mutate({ path: 'numbers/' + number.id + '/settings', body: {
          name: name.trim() || number.number, description, teamId: number.teamId, revision: number.revision,
        } }, { onSuccess: () => setEditing(false) })
      }}>
        <FormField label={t('numberName')}><Input value={name} onChange={(event) => setName(event.target.value)} /></FormField>
        <FormField label={t('description')}><Textarea value={description}
          onChange={(event) => setDescription(event.target.value)} /></FormField>
        <SmsError error={smsErrorMessage(action.error)} />
        <div><button className="admin-button admin-button-primary" disabled={action.isPending}
          type="submit">{t('saveChanges')}</button></div>
      </form>
    </Dialog>
    <ConfirmDialog open={release} title={t('releaseNumber') + ' · ' + number.number}
      body={t(smsReviewEnabled ? 'releaseConfirm' : 'liveReleaseConfirm')} destructive
      confirmLabel={t('releaseNumber')} cancelLabel={t('cancel')} pending={action.isPending}
      onCancel={() => setRelease(false)} onConfirm={() => action.mutate({ path: 'numbers/' + number.id + '/release',
        body: { revision: number.revision, idempotencyKey: releaseKey } }, { onSuccess: () => setRelease(false) })} />
  </>
}

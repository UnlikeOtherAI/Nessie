import { useNumberSettings } from './useNumberSettings'
import { Trans } from 'react-i18next'
import { smsCountryName } from '../../../facades/sms/display'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { Dialog } from '../../shared/Dialog'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { SaveStatus } from '../../shared/SaveStatus'
import { SmsError } from './SmsPage'
import { smsReviewEnabled } from '../../../lib/sms-review'

/**
 * A number's human details and lifecycle. Provider configuration belongs to automatic setup. Its name and
 * description save as they change (docs/standards/design-system.md → "Settings save as they change"): each is sent
 * when the person stops typing or leaves the field, over the number as the server last read it, with that read's
 * revision; another person's newer save is reloaded and said so.
 */
export const NumberSettings = ({ number }: { number: SmsNumber }) => {
  const { t, i18n, name, setName, description, setDescription, editing, setEditing, release, setRelease, conflict,
    action, autosave, change, busy, edit, pause, remove } = useNumberSettings(number)
  return <>
    <Section title={t('numberDetails')}>
      {number.name !== number.number && <p>{number.number}</p>}
      <p>{smsCountryName(number.country, i18n.resolvedLanguage)}</p>
      <p>{t('legalBusiness')}: {number.businessName}</p>
      {number.description && <p>{number.description}</p>}
      <div><button type="button" className="admin-button admin-button-secondary" disabled={!number.canManage || busy}
        onClick={edit}>{t('editNumber')}</button></div>
    </Section>
    {number.smsCapable && <Section title={t('internationalSms')}><p><Trans ns="sms" i18nKey="internationalSupport"
      components={{ support: <a href="mailto:support@nessie.works" className="text-[color:var(--lnk)] hover:underline" /> }} />
    </p></Section>}
    <Section title={t('numberLifecycle')} description={t(number.smsCapable ? 'releaseExplanation' : 'voiceReleaseExplanation')}>
      <div className="flex flex-wrap gap-3">
        <button className="admin-button admin-button-secondary" disabled={!number.canManage || busy || number.status === 'unacquired'}
          onClick={pause} type="button">
          {number.smsCapable ? t(number.status === 'paused' ? 'resumeSending' : 'pauseSending')
            : t(number.status === 'paused' ? 'resumeCalls' : 'pauseCalls')}
        </button>
        <button className="admin-button admin-button-secondary" disabled={!number.canManage || busy || number.status === 'unacquired'}
          onClick={() => setRelease(true)} type="button">{t('releaseNumber')}</button>
      </div>
      {!editing && <SmsError error={smsErrorMessage(action.error)} />}
    </Section>
    <Dialog open={editing} title={t('editNumber')} onClose={() => { autosave.flush(); setEditing(false) }}>
      <div className="grid gap-5">
        <FormField label={t('numberName')}><Input value={name} placeholder={number.number}
          onChange={(event) => { setName(event.target.value); change({ name: event.target.value }) }}
          onBlur={autosave.flush} onKeyDown={(event) => { if (event.key === 'Enter') autosave.flush() }} /></FormField>
        <FormField label={t('description')}><Textarea value={description}
          onChange={(event) => { setDescription(event.target.value); change({ description: event.target.value }) }}
          onBlur={autosave.flush} /></FormField>
        <SaveStatus state={conflict ? 'failed' : autosave.state} onRetry={conflict ? undefined : autosave.retry}
          error={conflict ? t('updatedElsewhere') : smsErrorMessage(autosave.error)?.message} />
      </div>
    </Dialog>
    <ConfirmDialog open={release} title={t('releaseNumber') + ' · ' + number.number}
      body={t(smsReviewEnabled ? 'releaseConfirm' : 'liveReleaseConfirm')} destructive
      confirmLabel={t('releaseNumber')} cancelLabel={t('cancel')} pending={action.isPending}
      onCancel={() => setRelease(false)} onConfirm={remove} />
  </>
}

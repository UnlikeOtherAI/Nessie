import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { Trans, useTranslation } from 'react-i18next'
import { useAutosave } from '../../../hooks/useAutosave'
import { smsKeys } from '../../../facades/sms/keys'
import { smsCountryName } from '../../../facades/sms/display'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { Dialog } from '../../shared/Dialog'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { SaveStatus } from '../../shared/SaveStatus'
import { SmsError } from './SmsPage'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { Checkbox } from '../../primitives/Checkbox'

type Details = { name?: string; description?: string }

/**
 * A number's human details and lifecycle. Provider configuration belongs to automatic setup. Its name and
 * description save as they change (docs/standards/design-system.md → "Settings save as they change"): each is sent
 * when the person stops typing or leaves the field, over the number as the server last read it, with that read's
 * revision; another person's newer save is reloaded and said so.
 */
export const NumberSettings = ({ number }: { number: SmsNumber }) => {
  const { t, i18n } = useTranslation('sms')
  const shown = (row: Pick<SmsNumber, 'name' | 'number'>) => row.name === row.number ? '' : row.name
  const [name, setName] = useState(shown(number))
  const [description, setDescription] = useState(number.description)
  const [editing, setEditing] = useState(false)
  const [release, setRelease] = useState(false)
  const [conflict, setConflict] = useState(false)
  const action = useSmsAction()
  const settings = useSmsAction()
  const voiceService = useSmsAction()
  const cache = useQueryClient()
  // The number as the server last answered: a save waits for the read its own save prompted, so the next one
  // carries the revision that save made.
  const live = () => cache.getQueryData<{ numbers: SmsNumber[] }>(smsKeys.directory())?.numbers
    .find((row) => row.id === number.id) ?? number
  const autosave = useAutosave<Details>(async (patch) => {
    const current = live()
    await settings.mutateAsync({ path: 'numbers/' + number.id + '/settings', body: {
      name: (patch.name ?? shown(current)).trim() || current.number,
      description: patch.description ?? current.description, teamId: current.teamId, revision: current.revision } })
  }, (_patch, error) => {
    if (!(error instanceof ApiClientError && error.code === 'REVISION_CHANGED')) return
    // Somebody else saved first: show what they saved, and say so.
    void cache.invalidateQueries({ queryKey: smsKeys.directory() }).then(() => {
      const current = live()
      setName(shown(current)); setDescription(current.description); setConflict(true)
    })
  })
  const change = (patch: Details) => { setConflict(false); autosave.saveAfterRest(patch) }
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
          setName(shown(number)); setDescription(number.description); setConflict(false); setEditing(true)
        }}>{t('editNumber')}</button></div>
    </Section>
    <Section title={t('voiceService')} description={t('voiceServiceExplanation')}>
      <Checkbox target="touch" label={t('allowCalls')} checked={number.voiceAllowed}
        disabled={!number.canManage || busy || number.voiceCapable === false || voiceService.isPending}
        onChange={(allowed) => voiceService.mutate({ path: 'numbers/' + number.id + '/voice-service',
          body: { allowed, revision: number.revision } })} />
      <p className="text-sm text-[color:var(--tx2)]">{t('callChargesExplanation')}</p>
      <SmsError error={voiceService.error ? smsErrorMessage(voiceService.error) : undefined} />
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
      onCancel={() => setRelease(false)} onConfirm={() => action.mutate({ path: 'numbers/' + number.id + '/release',
        body: { revision: number.revision, idempotencyKey: releaseKey } }, { onSuccess: () => setRelease(false) })} />
  </>
}

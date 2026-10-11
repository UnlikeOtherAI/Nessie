import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { smsCountryName } from '../../../facades/sms/display'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'
import { SmsOperation } from './SmsOperation'
import { smsReviewEnabled } from '../../../lib/sms-review'

export const NumberSettings = ({ number, teams }: {
  number: SmsNumber; teams: { id: string; name: string }[]
}) => {
  const { t, i18n } = useTranslation('sms')
  const [name, setName] = useState(number.name)
  const [description, setDescription] = useState(number.description)
  const [teamId, setTeamId] = useState(number.teamId ?? '')
  const [confirm, setConfirm] = useState<'assign' | 'release' | null>(null)
  const action = useSmsAction()
  const [releaseKey] = useState(() => crypto.randomUUID())
  const [routingKey] = useState(() => crypto.randomUUID())
  const busy = action.isPending || Boolean(number.operation
    && ['pending', 'dispatching', 'uncertain', 'reserved', 'awaiting_payment',
      'acquisition_billing_pending', 'released_billing_pending', 'payment_cancellation_pending'].includes(number.operation.state))
  const save = () => action.mutate({ path: 'numbers/' + number.id + '/settings', body: {
    name, description, teamId: teamId || null, revision: number.revision,
  } }, { onSuccess: () => setConfirm(null) })
  return <>
    {number.operation && <SmsOperation operation={number.operation} />}
    <Section title={t('numberDetails')} description={t('orgAssignmentExplanation')}>
      <p>{number.number} · {smsCountryName(number.country, i18n.resolvedLanguage)} · {t('mobileSms')}</p>
      <p>{t('legalBusiness')}: {number.businessName}</p>
      <form className="grid gap-5" onSubmit={(event) => {
        event.preventDefault()
        if (number.teamId && number.teamId !== teamId) setConfirm('assign')
        else save()
      }}>
        <FormField label={t('numberName')} required><Input value={name} required disabled={!number.canManage}
          onChange={(event) => setName(event.target.value)} /></FormField>
        <FormField label={t('description')}><Textarea value={description} disabled={!number.canManage}
          onChange={(event) => setDescription(event.target.value)} /></FormField>
        <FormField label={t('assignedTeam')}><Select value={teamId} disabled={!number.canManage}
          onChange={(event) => setTeamId(event.target.value)}>
          <option value="">{t('unassigned')}</option>
          {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
        </Select></FormField>
        <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
        <div><button className="admin-button admin-button-primary" disabled={!number.canManage || busy || number.status === 'unacquired'}
          type="submit">{t('saveChanges')}</button></div>
      </form>
    </Section>
    <Section title={t('readiness')}>
      {[
        ['routing', number.routingReady], ['registration', number.registrationReady], ['team', Boolean(number.teamId)],
      ].map(([label, ready]) => <div key={String(label)} className="flex items-center justify-between gap-3">
        <span>{t(`readinessItems.${label}`)}</span><SmsStatus status={ready ? 'ready' : 'setup'} />
      </div>)}
      {!number.routingReady && number.status !== 'unacquired' && <div>
        <button type="button" className="admin-button admin-button-primary"
          disabled={!number.canManage || busy || !number.teamId}
          onClick={() => action.mutate({ path: 'numbers/' + number.id + '/routing',
            body: { revision: number.revision, idempotencyKey: routingKey } })}>{t('setUpMessaging')}</button>
      </div>}
      {!number.registrationReady && <p className="text-sm">{t('registrationUnverified')}</p>}
    </Section>
    <Section title={t('numberLifecycle')} description={t('releaseExplanation')}>
      <div className="flex flex-wrap gap-3">
        <button className="admin-button admin-button-secondary" disabled={!number.canManage || busy || number.status === 'unacquired'}
          onClick={() => action.mutate({ path: 'numbers/' + number.id + '/pause',
            body: { paused: number.status !== 'paused', revision: number.revision } })} type="button">
          {t(number.status === 'paused' ? 'resumeSending' : 'pauseSending')}
        </button>
        <button className="admin-button admin-button-secondary" disabled={!number.canManage || busy || number.status === 'unacquired'}
          onClick={() => setConfirm('release')} type="button">{t('releaseNumber')}</button>
      </div>
    </Section>
    <ConfirmDialog open={confirm !== null}
      title={t(confirm === 'release' ? 'releaseNumber' : 'changeTeam') + ' · ' + number.number}
      body={t(confirm === 'release' ? smsReviewEnabled ? 'releaseConfirm' : 'liveReleaseConfirm' : 'changeTeamConfirm')}
      destructive={confirm === 'release'}
      confirmLabel={t(confirm === 'release' ? 'releaseNumber' : 'confirm')} cancelLabel={t('cancel')} pending={action.isPending}
      onCancel={() => setConfirm(null)} onConfirm={() => {
        if (confirm === 'assign') save()
        else action.mutate({ path: 'numbers/' + number.id + '/release',
          body: { revision: number.revision, idempotencyKey: releaseKey } },
          { onSuccess: () => setConfirm(null) })
      }} />
  </>
}

export const MessagingSettings = ({ number }: { number: SmsNumber }) => {
  const isOperator = useIsSuperAdmin()
  const { t } = useTranslation('sms')
  const [smartEncoding, setSmartEncoding] = useState(number.smartEncoding)
  const [validityPeriod, setValidityPeriod] = useState(number.validityPeriod)
  const action = useSmsAction()
  const [attempt, setAttempt] = useState<{ signature: string; key: string }>()
  const busy = action.isPending || Boolean(number.operation
    && ['pending', 'dispatching', 'uncertain', 'reserved'].includes(number.operation.state))
  if (!number.serviceName) return <Section title={t('setUpMessaging')}><p>{t('messagingNotReady')}</p></Section>
  return <>
    {number.operation && <SmsOperation operation={number.operation} />}
    <Section title={number.serviceName} description={t('serviceScope', { numbers: number.serviceNumbers.join(', ') })}>
      <form className="grid gap-5" onSubmit={(event) => {
        event.preventDefault()
        const signature = JSON.stringify([number.revision, smartEncoding, validityPeriod])
        const idempotencyKey = attempt?.signature === signature ? attempt.key : crypto.randomUUID()
        setAttempt({ signature, key: idempotencyKey })
        action.mutate({ path: 'numbers/' + number.id + '/messaging', body: {
          smartEncoding, validityPeriod, revision: number.revision, idempotencyKey,
        } })
      }}>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={smartEncoding} disabled={!number.canManage}
          onChange={(event) => setSmartEncoding(event.target.checked)} />{t('smartEncoding')}</label>
        <p className="text-sm text-[color:var(--tx2)]">{t('smartEncodingExplanation')}</p>
        <FormField label={t('validityPeriod')} help={t('validityExplanation')}><Input type="number" min={1} max={36000}
          value={validityPeriod} disabled={!number.canManage}
          onChange={(event) => setValidityPeriod(Number(event.target.value))} /></FormField>
        <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
        <div><button type="submit" className="admin-button admin-button-primary"
          disabled={busy || !number.canManage}>{t('saveService')}</button></div>
      </form>
    </Section>
    {isOperator && <Section title={t('managedSettings')} description={t('managedExplanation')}>
      <dl className="grid gap-4">
        {['webhooks', 'senderSelection', 'optOut', 'voice'].map((key) => <div key={key}>
          <dt className="font-medium">{t(`settings.${key}`)}</dt>
          <dd className="mt-1 text-sm text-[color:var(--tx2)]">{t(`settings.${key}Detail`)}</dd>
        </div>)}
      </dl>
      <a className="text-sm text-[color:var(--lnk)]" href="https://www.twilio.com/docs/messaging/services"
        target="_blank" rel="noreferrer">{t('providerSettingsGuide')}</a>
    </Section>}
  </>
}

import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { useSmsDirectory, useSmsStatus } from '../../../facades/sms/hooks'
import type { AdminItem, AdminPublisher, AdminScreen, AdminSheet } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useNumberSettings } from '../../../components/features/sms/useNumberSettings'
import { useNumberSetup } from '../../../components/features/sms/useNumberSetup'
import { useSmsOperation } from '../../../components/features/sms/useSmsOperation'
import { AdminContent, useAdminList } from './AdminContent'
import { NumberRouting, useSmsErrors, type NumberPage } from './NumberRouting'
import { usePhoneCopy } from './PhoneNumbers'

export default function PhoneNumber({ publish }: AdminPublisher) {
  const { t } = useTranslation('sms')
  const parts = useLocation().pathname.split('/')
  const teamId = parts[2] === 'teams' ? parts[3] : undefined
  const { me } = useAuthSession()
  const admin = useIsOrganizationAdmin()
  if (teamId ? me?.context.teamId !== teamId : !admin) {
    return <AdminContent publish={publish} title={t('number')} items={[{ id: 'denied', kind: 'empty',
      label: t(teamId ? 'selectTeamFirst' : 'adminRequired') }]} />
  }
  return <NumberReader publish={publish} teamId={teamId} id={parts[teamId ? 5 : 3]!} />
}

function NumberReader({ publish, teamId, id }: AdminPublisher & { teamId?: string; id: string }) {
  const { t } = useTranslation('sms')
  const { state } = useAdminList()
  const { country, owner, unconfigured } = usePhoneCopy()
  const status = useSmsStatus()
  const directory = useSmsDirectory(teamId)
  const number = directory.data?.numbers.find(row => row.id === id && (!teamId || row.teamId === teamId))
  const loading = state(status, t('loadFailed')) ?? (!status.data?.configured ? [unconfigured(!!teamId)]
    : state(directory, t('loadFailed')))
  if (loading || !number) return <AdminContent publish={publish} title={t('number')}
    items={loading ?? [{ id: 'missing', kind: 'empty', label: t('notFound') }]} />
  const items: AdminItem[] = [{ id: 'details', kind: 'row', label: number.name, meta: t(`status.${number.status}`),
    detail: [number.name !== number.number && number.number, number.description, country(number.country),
      t('legalBusiness') + ': ' + number.businessName, number.teamName && t('team') + ': ' + number.teamName,
      owner(number)].filter(Boolean).join('\n') }]
  if (smsReviewEnabled) items.push({ id: 'sample', kind: 'notice', label: t('sampleData') + '\n' + t('sampleExplanation') })
  if (teamId && number.smsCapable && number.status === 'setup') {
    items.push({ id: 'setup-needed', kind: 'notice', label: t('teamSetupNeeded') })
  }
  items.push({ id: 'help', kind: 'row', label: t('howItWorks'),
    detail: t(!number.smsCapable ? 'help.callsOnly' : !teamId ? 'help.numbers'
      : number.personalOwnerSubject ? 'help.personal' : 'help.team') })
  const screen = { title: number.name, publish, items }
  if (teamId) return <NumberRouting {...screen} number={number} team />
  if (number.status === 'released') {
    items.push({ id: 'released', kind: 'notice', label: t('releasedExplanation') })
    return number.operation ? <ReleasedOperation {...screen} number={number} /> : <AdminContent {...screen} />
  }
  return <NumberSettings {...screen} key={number.id} number={number} teams={directory.data?.teams ?? []} />
}

function ReleasedOperation({ number, ...screen }: NumberPage) {
  const operation = number.operation!
  return <NumberOperation {...screen} operation={operation} number={number} />
}

export function NumberOperation({ operation, number, ...screen }: AdminPublisher & AdminScreen & {
  operation: { id: string; kind: string; state: string }; number?: NumberPage['number']
}) {
  const extra = useOperationItems(operation, number)
  return <AdminContent {...screen} items={[...screen.items, ...extra]} />
}

export function useOperationItems(operation: { id: string; kind: string; state: string }, number?: NumberPage['number']) {
  const state = useSmsOperation({ operation })
  const navigate = useOpenRoute()
  const errors = useSmsErrors()
  const items: AdminItem[] = []
  if (state?.payment && number) {
    const params = new URLSearchParams({ country: number.country, application: number.applicationId,
      step: 'chooseNumber', operation: operation.id })
    items.push({ id: 'payment', kind: 'button', label: state.t('payment.title', { count: 1 }),
      run: () => void navigate('/admin/phone-numbers/new?' + params) })
  } else if (state && !state.payment) {
    const { t, message, action, resumable } = state
    const path = 'operations/' + operation.id + '/'
    items.push({ id: 'operation', kind: 'notice', label: t(message) },
      { id: 'reconcile', kind: 'button', label: t('checkStatus'), disabled: action.isPending,
        run: () => action.mutate({ path: path + 'reconcile' }) })
    if (resumable) items.push({ id: 'resume', kind: 'button', disabled: action.isPending, primary: true,
      label: t(operation.kind === 'submission' ? 'continue' : 'continueSetup'),
      run: () => action.mutate({ path: path + 'resume' }) })
    items.push(...errors('operation-error', smsErrorMessage(action.error)))
  }
  return items.map(item => ({ ...item, id: operation.id + '-' + item.id }))
}

function NumberSettings({ number, teams, ...screen }: NumberPage & { teams: { id: string; name: string }[] }) {
  const { t: common } = useTranslation('common')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId
  const selected = !!teamId && teamId === number.teamId
  const directory = useSmsDirectory(teamId, selected)
  const setup = useNumberSetup(number, teams)
  const { t, name, setName, description, setDescription, editing, setEditing, release, setRelease, conflict,
    action, autosave, change, busy, edit, pause, remove, revision } = useNumberSettings(number)
  const errors = useSmsErrors()
  const { state } = useAdminList()
  const items = [...screen.items]
  if (setup.needed) {
    items.push({ id: 'setup', kind: 'row', label: t('numberSetupTitle'),
      detail: [number.smsCapable && t('numberSetupExplanation'), t(!number.teamId ? 'assigningTeam' : 'settingUpMessaging')]
        .filter(Boolean).join('\n') }, ...errors('setup-error', setup.error))
    if (!setup.pending && setup.error) items.push({ id: 'retry-setup', kind: 'button',
      label: t('continueSetup'), run: setup.run })
  }
  const disabled = !number.canManage || busy
  items.push({ id: 'edit', kind: 'button', label: t('editNumber'), disabled, run: edit })
  if (number.smsCapable) items.push({ id: 'international', kind: 'row', label: t('internationalSms'),
    detail: t('internationalSupport').replaceAll('<support>', '').replaceAll('</support>', ''),
    run: () => void openExternalUrl('mailto:support@nessie.works') })
  const paused = number.status === 'paused'
  const unavailable = disabled || number.status === 'unacquired'
  items.push({ id: 'lifecycle', kind: 'row', label: t('numberLifecycle'),
    detail: t(number.smsCapable ? 'releaseExplanation' : 'voiceReleaseExplanation') },
  { id: 'pause', kind: 'button', disabled: unavailable, run: pause, label: number.smsCapable
    ? t(paused ? 'resumeSending' : 'pauseSending') : t(paused ? 'resumeCalls' : 'pauseCalls') },
  { id: 'release', kind: 'button', danger: true, disabled: unavailable,
    label: t('releaseNumber'), run: () => setRelease(true) })
  if (!editing) items.push(...errors('lifecycle-error', smsErrorMessage(action.error)))
  let sheet: AdminSheet | undefined
  if (editing && number.canManage) {
    const close = () => { autosave.flush(); setEditing(false) }
    const nameId = 'name-' + revision
    const descriptionId = 'description-' + revision
    const body: AdminItem[] = [
      { id: nameId, kind: 'field', form: 'details', label: t('numberName'), placeholder: number.number,
        value: name, run: values => { const value = values[nameId]!; setName(value); change({ name: value }) } },
      { id: descriptionId, kind: 'area', form: 'details', label: t('description'), value: description,
        run: values => {
          const value = values[descriptionId]!
          setDescription(value)
          change({ description: value })
        } },
    ]
    if (conflict) body.push(...errors('conflict', t('updatedElsewhere')))
    else if (autosave.state === 'failed') {
      body.push(...errors('save-error', smsErrorMessage(autosave.error) ?? common('autosave.failed')),
        { id: 'retry', kind: 'button', label: common('autosave.retry'), run: autosave.retry })
    } else if (autosave.state === 'saved' || autosave.state === 'saving') {
      body.push({ id: 'save', kind: 'notice', label: common(autosave.state === 'saved' ? 'autosave.saved' : 'autosave.saving') })
    }
    body.push({ id: 'done', kind: 'button', label: t('done'), run: close })
    sheet = { title: t('editNumber'), items: body, close }
  } else if (release && number.canManage) {
    const close = () => { if (!action.isPending) setRelease(false) }
    sheet = { title: t('releaseNumber') + ' · ' + number.number, close, items: [
      { id: 'warning', kind: 'notice', tone: 'warning', label: t(smsReviewEnabled ? 'releaseConfirm' : 'liveReleaseConfirm') },
      ...errors('error', smsErrorMessage(action.error)),
      { id: 'confirm', kind: 'button', danger: true, disabled: unavailable, label: t('releaseNumber'), run: remove },
      { id: 'cancel', kind: 'button', disabled: action.isPending, label: t('cancel'), run: close },
    ] }
  }
  if (selected) {
    const pending = state(directory, t('loadFailed'), 'team-')
    const row = directory.data?.numbers.find(row => row.id === number.id && row.teamId === teamId)
    if (pending) items.push(...pending)
    else if (row) return <NumberRouting {...screen} number={row} items={items} team={false} sheet={sheet} />
  }
  return <AdminContent {...screen} items={items} sheet={sheet} />
}

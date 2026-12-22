import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { cancelFailureCopy } from '../../../components/features/deep-water/deep-water-text'
import { deepWaterTeamStatus, openResearchSentence } from '../../../components/features/deep-water/deep-water-team-copy'
import { useOpenResearch, useTeamResearch } from '../../../components/features/deep-water/useTeamResearch'
import { AdminContent } from './AdminContent'

type Frame = AdminPublisher & AdminScreen

export function Research(screen: Frame) {
  const { t } = useTranslation('deepWater')
  const { t: common } = useTranslation('common')
  const model = useTeamResearch()
  const { readiness } = model
  const items = [...screen.items]
  if (model.unread) {
    if (readiness.isError) items.push({ id: 'readiness', kind: 'empty', label: t('status.readiness.unreadTitle'),
      detail: t('status.readiness.unreadMessage') },
        { id: 'retry', kind: 'button', label: common('retry'), run: readiness.retry })
    else items.push({ id: 'loading', kind: 'loading' })
    return <AdminContent {...screen} items={items} />
  }
  const { state, teamEnabled, controls, change, setEnabled, confirmingOff, setConfirmingOff, failure, conflict } = model
  const busy = setEnabled.isPending
  items.push({ id: 'readiness', kind: 'notice',
    label: deepWaterTeamStatus(state, teamEnabled, readiness.viewerIsOrganizationAdmin) })
  for (const control of controls) {
    const off = control === 'turn_off'
    items.push({ id: control, kind: 'button', disabled: busy, primary: !off,
      label: busy && setEnabled.variables && !off ? t('team.working')
        : t(off ? 'team.control.turnOff' : control === 'turn_on' ? 'team.control.turnOn' : 'team.control.update'),
      run: () => off ? setConfirmingOff(true) : change(true) })
  }
  if (failure?.kind === 'message') items.push({ id: 'error', kind: 'notice', label: failure.message, tone: 'danger' })
  const frame = { ...screen, items }
  if (confirmingOff) {
    const close = () => { if (!busy) setConfirmingOff(false) }
    frame.sheet = { title: t('team.turnOffTitle'), close, items: [
      { id: 'warning', kind: 'notice', tone: 'warning', label: t('team.turnOffBody') },
      { id: 'confirm', kind: 'button', danger: true, disabled: busy,
        label: t(busy ? 'team.turningOff' : 'team.control.turnOff'), run: () => change(false) },
      { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: close },
    ] }
  }
  return conflict ? <OpenResearch {...frame} key={conflict.run.id} conflict={conflict} /> : <AdminContent {...frame} />
}

function OpenResearch({ conflict, ...screen }: Frame & { conflict: Parameters<typeof useOpenResearch>[0] }) {
  const { t, requester, standing, offerCancel, view, cancelRun, cancel, error } = useOpenResearch(conflict)
  const items: AdminItem[] = [...screen.items, { id: 'conflict', kind: 'notice',
    label: openResearchSentence(conflict.run, requester?.named ? requester.name : null, standing) }]
  if (standing === 'cancel_failed' && view?.cancelFailure) items.push({ id: 'failed', kind: 'notice', tone: 'danger',
    label: cancelFailureCopy(view.cancelFailure.code) })
  if (offerCancel) items.push({ id: 'cancel-run', kind: 'button', danger: true, disabled: cancel.isPending,
    label: t(cancel.isPending ? 'team.cancelling' : standing === 'can_cancel' ? 'team.cancel' : 'team.cancelAgain'),
    run: cancelRun })
  if (error) items.push({ id: 'cancel-error', kind: 'notice', tone: 'danger', label: error })
  return <AdminContent {...screen} items={items} />
}

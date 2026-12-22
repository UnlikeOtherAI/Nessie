import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher, AdminScreen, AdminSheet } from '../../../lib/native-admin-presentation'
import { useArchiveConfirmation } from '../../../components/features/settings/useArchiveConfirmation'
import { useTeamDanger } from '../../../components/features/settings/useTeamDanger'
import { useConfirmationDelay } from '../../../components/shared/useConfirmationDelay'
import { AdminContent } from './AdminContent'

type Frame = AdminScreen & AdminPublisher

export function ArchiveTeam(frame: Frame) {
  const { t } = useTranslation('settings')
  const action = useTeamDanger()
  if (!action) return <AdminContent {...frame} items={[...frame.items,
    { id: 'unavailable', kind: 'notice', tone: 'danger', label: t('danger.unavailable') }]} />
  return <ArchiveFlow {...frame} key={action.teamId} action={action} />
}

function ArchiveFlow({ action, ...frame }: Frame & { action: NonNullable<ReturnType<typeof useTeamDanger>> }) {
  const { t } = useTranslation('settings')
  const { begin, close, advance, pending, failed, step } = useArchiveConfirmation(action.onArchive)
  const team = action.teamName
  const items: AdminItem[] = [...frame.items,
    { id: 'team', kind: 'row', label: team, detail: t('danger.description', { team }) },
    { id: 'shared', kind: 'notice', tone: 'warning', label: t('danger.sharedScope') },
    { id: 'retention', kind: 'notice', label: t('danger.retention') },
    { id: 'archive', kind: 'button', danger: true, label: t('danger.deleteTeam'), run: begin },
  ]
  if (step === 0) return <AdminContent {...frame} items={items} />
  const body: AdminItem[] = [{ id: 'body', kind: 'notice', tone: 'warning',
    label: t(step === 1 ? 'danger.firstBody' : 'danger.finalBody', { team }) }]
  if (step === 2) body.push({ id: 'shared', kind: 'notice', tone: 'warning', label: t('danger.sharedScope') })
  if (failed) body.push({ id: 'failed', kind: 'notice', tone: 'danger', label: t('danger.failed', { team }) })
  body.push({ id: 'cancel', kind: 'button', label: t('danger.keepTeam'), run: close, disabled: pending })
  const sheet = { title: t(step === 1 ? 'danger.firstTitle' : 'danger.finalTitle'), items: body, close }
  const label = t(pending ? 'danger.stopping' : failed ? 'danger.retry'
    : step === 1 ? 'danger.firstConfirm' : 'danger.finalConfirm')
  return <Confirmation key={step} {...frame} items={items} sheet={sheet}
    followUp={step === 2} label={label} pending={pending} advance={advance} />
}

function Confirmation({ sheet, followUp, label, pending, advance, ...frame }: Frame & {
  sheet: AdminSheet; followUp: boolean; label: string; pending: boolean; advance: () => void
}) {
  const ready = useConfirmationDelay(true, followUp)
  const items: AdminItem[] = [...sheet.items, {
    id: followUp ? 'final' : 'first', kind: 'button', label, danger: true, run: advance, disabled: pending || !ready,
  }]
  return <AdminContent {...frame} sheet={{ ...sheet, items }} />
}

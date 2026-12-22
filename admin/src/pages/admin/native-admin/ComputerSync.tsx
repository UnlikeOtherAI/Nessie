import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { ComputerSync as Sync, ComputerSyncActions } from '../../../components/features/executors/home/computer-page-model'
import { syncConflictGroups } from '../../../components/features/executors/home/computer-sync-state'
import { useComputerSync } from '../../../components/features/executors/home/ComputerSyncTab'
import { useComputerWords } from '../../../components/features/executors/home/computer-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'

export function ComputerSync({ actions, frame, name, sync }: {
  actions: ComputerSyncActions; frame: AccountFrame; name: string; sync: Sync
}) {
  const now = Date.now()
  const { t, confirming, setConfirming, state, folder, counts, owner, line, asking, facts, turnOff,
    held, conflicts, deciding } = useComputerSync({ name, sync, now })
  const words = useComputerWords()
  const { pending } = actions
  const items: AdminItem[] = [...frame.items, { id: 'sync', kind: 'row', label: t('sync.title'),
    detail: t('sync.description', { name }) },
  { id: 'status', kind: 'row', label: t(`sync.state.${state}.label`), detail: line }]
  const button = (id: string, label: string, run: () => void, danger = false) =>
    items.push({ id, kind: 'button', label, run, disabled: pending, danger })
  if (sync.health && sync.health.reason !== 'held_deletes') items.push({ id: 'health', kind: 'notice', tone: 'danger',
    label: t(`sync.health.${sync.health.reason}`, { name }) })
  if (asking) {
    items.push({ id: 'disclosure', kind: 'notice', tone: 'warning', label: t('sync.allow.disclosure', { name, folder }) })
    button('allow', t('sync.allow.button'), actions.onAllow)
  }
  for (const [index, fact] of facts.entries()) {
    items.push({ id: 'fact-' + index, kind: 'row', label: String(fact.label), detail: String(fact.value) })
  }
  if (counts && counts.notSynced > 0) items.push({ id: 'excluded', kind: 'notice',
    label: t('sync.notSynced', { count: counts.notSynced }) })
  if (owner) {
    const change = sync.status === 'needs_reauthorization' ? 'reauthorize' : sync.status === 'live' ? 'pause'
      : sync.status === 'paused' ? 'resume' : undefined
    if (change) button(change, t(`sync.controls.${change}`), () => actions.onTransition(change))
  } else items.push({ id: 'owner-only', kind: 'notice', label: t('sync.ownerOnly', { name }) })
  if (turnOff) button('disable', t(sync.status === 'requested' ? 'sync.controls.decline' : 'sync.controls.turnOff'),
    () => setConfirming('disable'), true)
  if (held && deciding) {
    items.push({ id: 'held', kind: 'row', label: t('sync.held.title'),
      detail: t(`sync.held.reason.${held.reason}`, { count: held.count, name }), meta: held.sample.join('\n') })
    button('restore', t('sync.held.restore'), () => actions.onHeldDeletes(held.batchId, 'restore'))
    button('delete', t('sync.held.delete'), () => setConfirming('deleteHeld'), true)
  }
  if (owner && deciding) {
    const { decisions, notes } = syncConflictGroups(conflicts)
    for (const group of ['conflicts', 'notes'] as const) {
      const rows = group === 'conflicts' ? decisions : notes
      if (group === 'notes' && !rows.length) continue
      items.push({ id: group, kind: 'row', label: t(`sync.${group}.title`), detail: t(`sync.${group}.description`, { name }) })
      if (!rows.length) items.push({ id: 'none', kind: 'notice', label: t('sync.conflicts.none') })
      for (const row of rows) {
        const { id, pageId } = row
        const applying = row.state === 'resolving'
        items.push({ id, kind: 'row', label: row.relPath, detail: t(`sync.reason.${row.reason}`, { name }),
          meta: applying ? t('sync.conflicts.applying', { name }) : words.ago(row.occurredAt, now) })
        if (applying) continue
        if (row.kind === 'conflicted_copy') {
          items.push({ id: 'mine-hint-' + id, kind: 'notice', label: t('sync.conflicts.keepMineHint', { name }) })
          button('mine-' + id, t('sync.conflicts.keepMine'), () => actions.onResolve(row, 'keep_mine'))
          items.push({ id: 'server-hint-' + id, kind: 'notice', label: t('sync.conflicts.keepNessieHint') })
          button('server-' + id, t('sync.conflicts.keepNessie'), () => actions.onResolve(row, 'keep_nessie'))
        } else button('dismiss-' + id, t('sync.conflicts.dismiss'), () => actions.onResolve(row, 'dismiss'))
        if (pageId) button('open-' + id, t('sync.conflicts.open'), () => actions.onOpenDocument(pageId))
      }
      if (group === 'conflicts' && sync.conflicts?.nextCursor) {
        items.push({ id: 'more', kind: 'notice', label: t('sync.conflicts.more') })
      }
    }
  }
  const remove = confirming === 'deleteHeld' && held && deciding
  if (remove || (confirming === 'disable' && turnOff)) {
    const close = () => setConfirming(null)
    const title = remove ? t('sync.held.confirmTitle', { count: held.count }) : t('sync.controls.turnOffTitle', { name })
    return <AdminContent {...frame} items={items} sheet={{ title, close, items: [
      { id: 'warning', kind: 'notice', tone: 'warning',
        label: t(remove ? 'sync.held.confirmBody' : 'sync.controls.turnOffBody', { name }) },
      { id: 'confirm', kind: 'button', danger: true, disabled: pending,
        label: t(remove ? 'sync.held.delete' : 'sync.controls.turnOff'), run: () => {
          if (remove) actions.onHeldDeletes(held.batchId, 'confirm')
          else actions.onTransition('disable')
          close()
        } },
      { id: 'cancel', kind: 'button', label: t('sync.cancel'), run: close },
    ] }} />
  }
  return <AdminContent {...frame} items={items} />
}

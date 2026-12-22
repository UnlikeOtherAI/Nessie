import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { KeyValueList, type KeyValueItem } from '../../../shared/KeyValueList'
import { Section } from '../../../shared/PageBody'
import type { ComputerSync, ComputerSyncActions } from './computer-page-model'
import { useComputerWords } from './computer-presentation'
import {
  COMPUTER_SYNC_TONES, computerSyncApplying, computerSyncPending, computerSyncState, openSyncConflicts,
} from './computer-sync-state'
import { ComputerSyncConflicts } from './ComputerSyncConflicts'
import { OpenNessieComputer } from './OpenNessieComputer'

type ComputerSyncTabProps = {
  actions: ComputerSyncActions
  /** The computer's name, as everyone sees it in Nessie. */
  name: string
  now: number
  sync: ComputerSync
}

const PRIMARY = 'admin-button admin-button-primary'
const SECONDARY = 'admin-button admin-button-secondary'

/**
 * Sync: whether this computer keeps a copy of the owner's documents in a
 * folder of its own, and what that copy is doing. The owner allows it with
 * one press (after reading where the copies will live — every document they
 * can read, sensitive and restricted ones included), pauses, resumes, turns it off, allows
 * it again when it stopped, and decides what sync could not decide alone. An
 * organisation administrator reads the state and may turn it off, and never
 * sees a file name.
 */
export const useComputerSync = ({ name, now, sync }: Omit<ComputerSyncTabProps, 'actions'>) => {
  const { t } = useTranslation('computerPage')
  const words = useComputerWords()
  const [confirming, setConfirming] = useState<'disable' | 'deleteHeld' | null>(null)
  const state = computerSyncState(sync)
  const folder = sync.rootLabel ?? t('sync.folderUnknown')
  const counts = sync.report?.counts
  const owner = sync.canManage
  const pendingFiles = computerSyncPending(sync)
  const line = state === 'syncing' && computerSyncApplying(sync) ? t('sync.conflicts.applying', { name })
    : state !== 'syncing' ? t(`sync.state.${state}.line`, { folder, name })
    : pendingFiles > 0 ? t('sync.syncingLine', { count: pendingFiles }) : t('sync.checkingLine')
  const asking = state === 'requested' && owner
  // Before it is allowed the folder is in the sentence; nothing else is known yet.
  const facts: KeyValueItem[] = state === 'not_requested' || state === 'requested' ? [] : [
    { label: t('sync.facts.folder'), mono: true, value: folder },
    ...(counts ? [{ label: t('sync.facts.files'), value: String(counts.entries) }] : []),
    { label: t('sync.facts.lastReport'), value: sync.lastReportAt ? words.ago(sync.lastReportAt, now) : t('sync.facts.never') },
  ]
  const turnOff = sync.canDisable && !['disabled', 'not_requested'].includes(sync.status)
  const held = owner ? sync.heldDeletes : undefined
  const conflicts = openSyncConflicts(sync).concat(sync.conflicts?.items.filter((row) => row.state === 'resolving') ?? [])
  // The states whose remedy is on the computer: its owner is sent to its Documents.
  const remedyThere = owner && (['not_requested', 'disabled', 'root_missing'].includes(state)
    || sync.health?.reason === 'engine_error')
  // Choices are carried out by the computer, so they are offered only while it syncs.
  const deciding = !['not_requested', 'requested', 'disabled'].includes(sync.status)
  return { t, confirming, setConfirming, state, folder, counts, owner, line, asking, facts, turnOff,
    held, conflicts, remedyThere, deciding }
}

export const ComputerSyncTab = ({ actions, name, now, sync }: ComputerSyncTabProps) => {
  const { t, confirming, setConfirming, state, folder, counts, owner, line, asking, facts, turnOff,
    held, conflicts, remedyThere, deciding } = useComputerSync({ name, now, sync })
  return (
    <div className="grid max-w-3xl gap-8">
      <Section description={t('sync.description', { name })} title={t('sync.title')}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Pill data-testid="folder-sync-state" height="control" tone={COMPUTER_SYNC_TONES[state]} uppercase={false}>
            {t(`sync.state.${state}.label`)}
          </Pill>
          <span className="min-w-0 text-sm text-[color:var(--tx2)]">{line}</span>
        </div>
        {sync.health && sync.health.reason !== 'held_deletes' ? (
          <Notice role="alert" tone="danger">{t(`sync.health.${sync.health.reason}`, { name })}</Notice>
        ) : null}
        {asking ? (
          <div className="grid gap-3" data-folder-sync-allow>
            <Notice tone="warning">{t('sync.allow.disclosure', { folder, name })}</Notice>
          </div>
        ) : null}
        {facts.length ? <KeyValueList items={facts} /> : null}
        {counts && counts.notSynced > 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('sync.notSynced', { count: counts.notSynced })}</p>
        ) : null}
        {owner || turnOff ? (
          <div className="flex flex-wrap gap-2">
            {asking ? (
              <button className={PRIMARY} disabled={actions.pending} onClick={actions.onAllow}
                type="button">{t('sync.allow.button')}</button>
            ) : null}
            {owner && sync.status === 'needs_reauthorization' ? (
              <button className={PRIMARY} disabled={actions.pending} onClick={() => actions.onTransition('reauthorize')}
                type="button">{t('sync.controls.reauthorize')}</button>
            ) : null}
            {owner && sync.status === 'live' ? (
              <button className={SECONDARY} disabled={actions.pending} onClick={() => actions.onTransition('pause')}
                type="button">{t('sync.controls.pause')}</button>
            ) : null}
            {owner && sync.status === 'paused' ? (
              <button className={SECONDARY} disabled={actions.pending} onClick={() => actions.onTransition('resume')}
                type="button">{t('sync.controls.resume')}</button>
            ) : null}
            {turnOff ? (
              <button className={SECONDARY} disabled={actions.pending} onClick={() => setConfirming('disable')}
                type="button">{sync.status === 'requested' ? t('sync.controls.decline') : t('sync.controls.turnOff')}</button>
            ) : null}
          </div>
        ) : null}
        {remedyThere ? <OpenNessieComputer executorId={sync.executorId} section="documents" /> : null}
        {owner ? null : <p className="text-sm text-[color:var(--tx3)]">{t('sync.ownerOnly', { name })}</p>}
      </Section>
      {held && deciding ? (
        <Section title={t('sync.held.title')}>
          <Notice tone="warning">{t(`sync.held.reason.${held.reason}`, { count: held.count, name })}</Notice>
          {held.sample.length ? (
            <ul className="grid gap-1 font-mono text-xs text-[color:var(--tx2)]">
              {held.sample.map((path) => <li className="break-all" key={path}>{path}</li>)}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button className={PRIMARY} disabled={actions.pending}
              onClick={() => actions.onHeldDeletes(held.batchId, 'restore')} type="button">{t('sync.held.restore')}</button>
            <button className={SECONDARY} disabled={actions.pending} onClick={() => setConfirming('deleteHeld')}
              type="button">{t('sync.held.delete')}</button>
          </div>
        </Section>
      ) : null}
      {owner && deciding ? (
        <ComputerSyncConflicts actions={actions} conflicts={conflicts} more={Boolean(sync.conflicts?.nextCursor)}
          name={name} now={now} />
      ) : null}
      <ConfirmDialog
        body={confirming === 'deleteHeld' ? t('sync.held.confirmBody', { name }) : t('sync.controls.turnOffBody', { name })}
        cancelLabel={t('sync.cancel')}
        confirmLabel={confirming === 'deleteHeld' ? t('sync.held.delete') : t('sync.controls.turnOff')}
        destructive
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (confirming === 'deleteHeld' && held) actions.onHeldDeletes(held.batchId, 'confirm')
          if (confirming === 'disable') actions.onTransition('disable')
          setConfirming(null)
        }}
        open={confirming !== null}
        pending={actions.pending}
        title={confirming === 'deleteHeld'
          ? t('sync.held.confirmTitle', { count: held?.count ?? 0 })
          : t('sync.controls.turnOffTitle', { name })}
      />
    </div>
  )
}

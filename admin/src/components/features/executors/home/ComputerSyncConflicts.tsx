import { useTranslation } from 'react-i18next'
import type { FolderSyncConflictRow } from '@nessie/schemas'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import type { ComputerSyncActions } from './computer-page-model'
import { useComputerWords } from './computer-presentation'
import { syncConflictGroups } from './computer-sync-state'

type ComputerSyncConflictsProps = {
  actions: ComputerSyncActions
  conflicts: FolderSyncConflictRow[]
  /** More rows than the first page; the rest come once these are decided. */
  more: boolean
  name: string
  now: number
}

const BUTTON = 'admin-button admin-button-compact admin-button-secondary'

/**
 * What sync could not settle by itself, in the two groups
 * `syncConflictGroups` makes: the decisions under "Needs your decision", the
 * notes after them. A choice is carried out on the computer, so a row being
 * applied says so and offers nothing more.
 */
export const ComputerSyncConflicts = ({ actions, conflicts, more, name, now }: ComputerSyncConflictsProps) => {
  const { t } = useTranslation('computerPage')
  const words = useComputerWords()
  const { decisions, notes } = syncConflictGroups(conflicts)
  const row = (conflict: FolderSyncConflictRow) => {
    const pageId = conflict.pageId
    return <Row
      key={conflict.id}
      wrapTitle
      subtitle={words.ago(conflict.occurredAt, now)}
      title={<span className="font-mono text-sm" data-sync-conflict-path>{conflict.relPath}</span>}
    >
      <p className="mt-1 whitespace-normal text-sm text-[color:var(--tx2)]">
        {t(`sync.reason.${conflict.reason}`, { name })}
      </p>
      {conflict.state === 'resolving' ? (
        <p className="mt-2 text-xs text-[color:var(--tx3)]" role="status">
          {t('sync.conflicts.applying', { name })}
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          {conflict.kind === 'conflicted_copy' ? (
            <>
              <button className={BUTTON} disabled={actions.pending} onClick={() => actions.onResolve(conflict, 'keep_mine')}
                title={t('sync.conflicts.keepMineHint', { name })} type="button">
                {t('sync.conflicts.keepMine')}
              </button>
              <button className={BUTTON} disabled={actions.pending} onClick={() => actions.onResolve(conflict, 'keep_nessie')}
                title={t('sync.conflicts.keepNessieHint')} type="button">
                {t('sync.conflicts.keepNessie')}
              </button>
            </>
          ) : (
            <button className={BUTTON} disabled={actions.pending} onClick={() => actions.onResolve(conflict, 'dismiss')}
              type="button">
              {t('sync.conflicts.dismiss')}
            </button>
          )}
          {pageId ? (
            <button className="admin-button admin-button-compact text-[color:var(--lnk)]"
              onClick={() => actions.onOpenDocument(pageId)} type="button">
              {t('sync.conflicts.open')}
            </button>
          ) : null}
        </div>
      )}
    </Row>
  }
  return (
    <>
      <Section description={t('sync.conflicts.description', { name })} title={t('sync.conflicts.title')}>
        {decisions.length ? <RowList label={t('sync.conflicts.list')}>{decisions.map(row)}</RowList>
          : <p className="text-sm text-[color:var(--tx3)]">{t('sync.conflicts.none')}</p>}
        {more ? <p className="text-xs text-[color:var(--tx3)]">{t('sync.conflicts.more')}</p> : null}
      </Section>
      {notes.length ? (
        <Section description={t('sync.notes.description', { name })} title={t('sync.notes.title')}>
          <div data-sync-notes>
            <RowList label={t('sync.notes.list')}>{notes.map(row)}</RowList>
          </div>
        </Section>
      ) : null}
    </>
  )
}

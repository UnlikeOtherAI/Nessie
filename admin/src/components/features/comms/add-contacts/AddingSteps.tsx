import type { CommsCustomerImportBatch } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { importCodeKey } from '../../../../facades/comms-customer-imports/errors'
import { Notice } from '../../../primitives/Notice'
import { StepHeading } from '../../../shared/StepHeading'
import { importOutcome } from './add-contacts-model'

/** Why an import is standing still, in the reader's words; nothing when it is not. */
export const ImportNotice = ({ batch }: { batch: CommsCustomerImportBatch }) => {
  const { t } = useTranslation('commsCrm')
  const stopped = ['blocked', 'approval_required', 'input_required', 'denied', 'cancelled', 'expired'].includes(batch.state)
  if (!batch.notice && !stopped) return null
  const key = batch.notice?.code === 'UNCERTAIN_WRITES' ? 'import.uncertainCaution'
    : stopped && batch.state !== 'blocked' ? `import.states.${batch.state}`
      : batch.notice ? importCodeKey(batch.notice.code) : 'import.states.blocked'
  return <Notice role="alert" tone="warning">{t(key)}</Notice>
}

/** Adding: a bar that moves, the count, and what closing the dialog would do. */
export const AddingBody = ({ batch, running }: { batch: CommsCustomerImportBatch; running: boolean }) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { pending, total } = batch.counts
  const title = running ? t('add.adding.title', { count: total, shown: number(total) }) : t('add.adding.pausedTitle')
  return (
    <div className="grid gap-4">
      <StepHeading text={t(running ? 'add.adding.text' : 'add.adding.pausedText')} title={title} />
      <progress
        aria-label={title}
        className="h-2 w-full"
        max={Math.max(1, total)}
        style={{ accentColor: 'var(--accent)' }}
        value={total - pending}
      />
      <p className="text-sm text-[color:var(--tx3)]" role="status">
        {t('add.adding.progress', { added: number(total - pending), total: number(total) })}
      </p>
      <ImportNotice batch={batch} />
    </div>
  )
}

/**
 * Done: how many are in and where, how many were already contacts, and —
 * only when it happened — how many are not in and where to see them.
 */
export const DoneBody = ({ batch, listName, onSeeWhich }: {
  batch: CommsCustomerImportBatch
  /** The list they joined; null when none was chosen or it has since been removed. */
  listName: string | null
  onSeeWhich: () => void
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const { added, existing, notAdded } = importOutcome(batch)
  const where = added === 0 ? null : listName ? t('add.done.inList', { list: listName }) : t('add.done.inContacts')
  const already = existing === 0 ? null : t(listName ? 'add.done.existingList' : 'add.done.existing', {
    count: existing, list: listName ?? '', shown: number(existing),
  })
  return (
    <div className="grid gap-4">
      <StepHeading
        text={[where, already].filter(Boolean).join(' ') || undefined}
        title={added === 0 ? t('add.done.titleNone') : t('add.done.title', { count: added, shown: number(added) })}
      />
      <ImportNotice batch={batch} />
      {notAdded > 0 ? (
        <Notice tone="warning">
          {t('add.done.notAdded', { count: notAdded, shown: number(notAdded) })}{' '}
          <button className="font-medium underline" onClick={onSeeWhich} type="button">{t('add.done.seeWhich')}</button>
        </Notice>
      ) : null}
    </div>
  )
}

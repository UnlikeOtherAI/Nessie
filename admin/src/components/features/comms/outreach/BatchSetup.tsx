import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OUTREACH_LIMITS, type OutreachBatch } from '@nessie/schemas'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { useOutreachTemplates } from '../../../../facades/comms/outreach'
import { Notice } from '../../../primitives/Notice'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { formatMoment } from '../newsletter/newsletter-format'
import { BatchReviewDialog } from './BatchReviewDialog'
import { BatchSetupRows } from './BatchSetupRows'
import { BatchStatusPill } from './BatchesTable'
import { CancelBatchDialog } from './CancelBatchDialog'
import { messageProblem } from './MessageFields'
import { useOutreachRefusal } from './outreach-errors'
import { isEditable } from './outreach-model'
import { useBatchDraft } from './useBatchDraft'

/**
 * A batch that has not gone yet: what it needs, each a row filled in place,
 * and at the bottom the one line that says whether it can go, beside Review.
 * Review works out who gets it first and only then offers Send. A batch an
 * agent proposed reads the same, with a line that says so; one somebody
 * already sent for later is read-only until it is cancelled.
 */
export const BatchSetup = ({ batch, now, onBack }: { batch: OutreachBatch; now: number; onBack: () => void }) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const refusal = useOutreachRefusal()
  const fromList = batch.audience.kind === 'list'
  const lists = useContactLists(fromList)
  const templates = useOutreachTemplates(batch.channel)
  const editor = useBatchDraft(batch)
  const [dialog, setDialog] = useState<'cancel' | 'review' | null>(null)
  const [attempted, setAttempted] = useState(false)
  const locked = !isEditable(batch.status)
  const { draft } = editor
  const listMissing = fromList && (!lists.isSuccess || !lists.data.some(row => row.id === draft.listId))
  const waiting = (fromList && !lists.isSuccess) || Boolean(draft.message.templateId && !templates.isSuccess)
  const problem = messageProblem(draft.message, batch.channel)
  const missing = [listMissing ? t('setup.steps.recipients') : null, problem ? t('setup.steps.message') : null]
    .filter((step): step is string => step !== null)
  const settling = editor.dirty || editor.autosave.state === 'saving'
  const review = () => {
    setAttempted(true)
    if (missing.length === 0 && !settling && !waiting) setDialog('review')
  }
  const actions: PageHeaderAction[] = [
    { id: 'more', items: [{ id: 'cancel', label: t('actions.cancelBatch'), onSelect: () => setDialog('cancel') }],
      kind: 'menu', label: t('actions.more'), priority: 10 },
  ]
  return (
    <>
      <ScreenHeader actions={actions} onBack={onBack}
        {...(locked ? {} : { rename: { label: t('rename.label'), maxLength: OUTREACH_LIMITS.nameCharacters,
          onRename: (name: string) => editor.change({ name }) } })}
        title={draft.name} />
      <PageBody className="gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <BatchStatusPill status={batch.status} />
          <SaveStatus error={editor.autosave.error ? refusal(editor.autosave.error, t('errors.notSaved')) : null}
            onRetry={editor.autosave.retry} state={editor.autosave.state} />
        </div>
        {batch.status === 'proposed' ? <Notice role="status" tone="info">{t('setup.proposedNotice')}</Notice> : null}
        {batch.status === 'approved' ? (
          <Notice role="status" tone="info">
            {t('setup.scheduledNotice', { count: batch.counts.recipients,
              when: formatMoment(batch.scheduledFor ?? batch.updatedAt, i18n.language) })}
          </Notice>
        ) : null}
        <BatchSetupRows attempted={attempted} batch={batch} editor={editor} lists={lists} locked={locked}
          now={now} templates={templates} />
      </PageBody>
      {locked ? null : (
        <PageFooter>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--sep)] py-3">
            <span className="text-sm text-[color:var(--tx2)]">
              {waiting ? null : missing.length > 0 ? t('setup.notReady', { steps: missing.join(', ') })
                : settling ? t('setup.saving') : t('setup.ready')}
            </span>
            <button className="admin-button admin-button-primary" disabled={settling || waiting}
              onClick={review} type="button">
              {t('setup.review')}
            </button>
          </div>
        </PageFooter>
      )}
      {dialog === 'review' ? (
        <BatchReviewDialog batch={batch} onClose={() => setDialog(null)} onSent={() => setDialog(null)} />
      ) : null}
      <CancelBatchDialog batch={dialog === 'cancel' ? batch : null} onClose={() => setDialog(null)} />
    </>
  )
}

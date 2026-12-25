import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import type { ExecutorRecordResponse } from '@nessie/schemas'
import {
  useMyExecutorWorkspaceReviews,
  usePrepareExecutorWorkspacePromotion,
} from '../../../facades/executors/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'

export type PreparedExecutorPromotion = {
  confirmationToken: string
  executorId: string
  promotionId: string
}

export type ExecutorDraftsListProps = {
  /** One computer's drafts only (its Activity tab); every one of yours when absent. */
  executorId?: string
  /** Names the executor each draft came from, where it is one this viewer can see. */
  executors: ExecutorRecordResponse[]
  /** Hands the prepared promotion to its own, password-confirmed review. */
  onPrepared: (prepared: PreparedExecutorPromotion) => void
}

/**
 * A person's own reviewed drafts — changes a run they started made to an
 * isolated copy — each the doorway to a separately confirmed write on the
 * computer. Preparing one never writes anything by itself.
 */
export const useComputerDrafts = ({ executorId, executors, onPrepared }: ExecutorDraftsListProps) => {
  const { t, i18n } = useTranslation('executors')
  const reviewsQuery = useMyExecutorWorkspaceReviews()
  const prepare = usePrepareExecutorWorkspacePromotion()
  const [error, setError] = useState<string | null>(null)
  const reviews = (reviewsQuery.data ?? []).filter((review) => !executorId || review.executorId === executorId)
  const executorNames = new Map(executors.map((executor) => [executor.id, executor.label]))

  const preparePromotion = async (reviewCommandId: string) => {
    setError(null)
    try {
      onPrepared(await prepare.mutateAsync({ reviewCommandId }))
    } catch (cause) {
      setError(formErrorMessage(cause, t('drafts.prepareFailed')))
    }
  }

  return { t, i18n, reviewsQuery, prepare, error, reviews, executorNames, preparePromotion }
}

export const ExecutorDraftsList = (props: ExecutorDraftsListProps) => {
  const { executorId } = props
  const { t, i18n, reviewsQuery, prepare, error, reviews, executorNames, preparePromotion } = useComputerDrafts(props)
  return (
    <div className="grid gap-3">
      <FormError>{error}</FormError>
      <QueryState
        className="py-6"
        emptyLabel={executorId
          ? t('drafts.emptyComputer')
          : t('drafts.empty')}
        errorLabel={t('drafts.loadFailed')}
        isEmpty={reviews.length === 0}
        loadingLabel={t('drafts.loading')}
        query={reviewsQuery}
      >
        {() => (
          <RowList label={t('drafts.title')}>
            {reviews.map((review) => (
              <Row
                key={review.commandId}
                subtitle={Number.isNaN(Date.parse(review.acknowledgedAt)) ? t('drafts.reviewed') : t('drafts.reviewedAt', { time: new Date(review.acknowledgedAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language) })}
                title={
                  `${executorNames.get(review.executorId) ?? t('drafts.computer')} · ${t('drafts.change', { count: review.changes.length })}`
                }
                trailing={
                  <button
                    className="admin-button admin-button-secondary"
                    disabled={prepare.isPending}
                    onClick={() => void preparePromotion(review.commandId)}
                    type="button"
                  >
                    {prepare.isPending && prepare.variables?.reviewCommandId === review.commandId
                      ? t('drafts.preparing')
                      : t('drafts.apply')}
                  </button>
                }
              >
                {/* The fingerprint the confirmation repeats, so the two can be matched. */}
                <code className="mt-0.5 block truncate text-[11px] text-[color:var(--tx3)]">
                  {review.manifestDigest}
                </code>
              </Row>
            ))}
          </RowList>
        )}
      </QueryState>
    </div>
  )
}

type ExecutorDraftsDialogProps = {
  executors: ExecutorRecordResponse[]
  onClose: () => void
  /** The dialog closes and hands the prepared promotion to its own confirmation. */
  onPrepared: (prepared: PreparedExecutorPromotion) => void
  open: boolean
}

/**
 * Every reviewed draft of yours, from the Computers header. They belong to the
 * runs *you* started rather than to one computer, so a draft from a machine you
 * can no longer open still has somewhere to appear; each computer's Activity
 * tab lists the ones from that machine.
 */
export const ExecutorDraftsDialog = ({ executors, onClose, onPrepared, open }: ExecutorDraftsDialogProps) => {
  const { t } = useTranslation('executors')
  return <Dialog
    description={t('drafts.description')}
    onClose={onClose}
    open={open}
    size="lg"
    title={t('drafts.title')}
  >
    {open ? <ExecutorDraftsList executors={executors} onPrepared={onPrepared} /> : null}
  </Dialog>
}

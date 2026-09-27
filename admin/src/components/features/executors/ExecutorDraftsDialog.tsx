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

type ExecutorDraftsListProps = {
  /** One computer's drafts only (its Activity tab); every one of yours when absent. */
  executorId?: string
  /** Names the executor each draft came from, where it is one this viewer can see. */
  executors: ExecutorRecordResponse[]
  /** Hands the prepared promotion to its own, password-confirmed review. */
  onPrepared: (prepared: PreparedExecutorPromotion) => void
}

const reviewedAt = (timestamp: string): string => {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? 'Reviewed' : `Reviewed ${date.toLocaleString()}`
}

/**
 * A person's own reviewed drafts — changes a run they started made to an
 * isolated copy — each the doorway to a separately confirmed write on the
 * computer. Preparing one never writes anything by itself.
 */
export const ExecutorDraftsList = ({ executorId, executors, onPrepared }: ExecutorDraftsListProps) => {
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
      setError(formErrorMessage(cause, 'That change could not be opened for review. Try again.'))
    }
  }

  return (
    <div className="grid gap-3">
      <FormError>{error}</FormError>
      <QueryState
        className="py-6"
        emptyLabel={executorId
          ? 'Nothing from your runs on this computer is waiting to be applied.'
          : 'No reviewed drafts are waiting to be applied.'}
        errorLabel="Your reviewed drafts could not be loaded."
        isEmpty={reviews.length === 0}
        loadingLabel="Loading your reviewed drafts…"
        query={reviewsQuery}
      >
        {() => (
          <RowList label="Your reviewed drafts">
            {reviews.map((review) => (
              <Row
                key={review.commandId}
                subtitle={reviewedAt(review.acknowledgedAt)}
                title={
                  `${executorNames.get(review.executorId) ?? 'Paired computer'} · `
                  + `${review.changes.length} change${review.changes.length === 1 ? '' : 's'}`
                }
                trailing={
                  <button
                    className="admin-button admin-button-secondary"
                    disabled={prepare.isPending}
                    onClick={() => void preparePromotion(review.commandId)}
                    type="button"
                  >
                    {prepare.isPending && prepare.variables?.reviewCommandId === review.commandId
                      ? 'Preparing…'
                      : 'Review and apply'}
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
export const ExecutorDraftsDialog = ({ executors, onClose, onPrepared, open }: ExecutorDraftsDialogProps) => (
  <Dialog
    description="Only changes from runs you started appear here. Applying one to the computer takes a separate confirmation with your password; nothing is written before that."
    onClose={onClose}
    open={open}
    size="lg"
    title="Your reviewed drafts"
  >
    {open ? <ExecutorDraftsList executors={executors} onPrepared={onPrepared} /> : null}
  </Dialog>
)

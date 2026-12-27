import { ApiClientError } from '@nessie/client-core'
import { readRunStop } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useContinueRun } from '../../../facades/runs/hooks'
import { Notice } from '../../primitives/Notice'

/**
 * Continue affordance under a run's stop notice.
 *
 * The worker stamps the notice message with
 * `metadata.runStop = { runId, stopReason, checkpointId?, continuable }` when a
 * run stops with durable working state saved
 * (docs/plans/2026-08-05-run-budgets-context-and-research-routing.md §6). The
 * button is an affordance, not a requirement — replying in the thread resumes
 * the same checkpoint through the ordinary run path.
 */
export const RunStopContinue = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const runStop = readRunStop(metadata)
  return runStop ? <ContinueAction key={runStop.runId} runId={runStop.runId} /> : null
}

const ContinueAction = ({ runId }: { runId: string }) => {
  const { t } = useTranslation('channels')
  const continueRun = useContinueRun()
  const { error } = continueRun
  // A reply or another client can claim this checkpoint before the press.
  if (continueRun.isSuccess || (error instanceof ApiClientError && error.code === 'RUN_CHECKPOINT_CONSUMED')) {
    return (
      <Notice className="mt-2" role="status" size="sm" tone="success">
        <strong>{t('run.continuedTitle')}</strong> {t('run.continuedBody')}
      </Notice>
    )
  }

  return (
    <div className="mt-2">
      <button
        className={[
          'inline-flex h-8 items-center justify-center rounded-md px-3',
          'text-xs font-semibold',
          'bg-[var(--accent)] text-[var(--on-accent)]',
          'disabled:cursor-not-allowed disabled:opacity-50',
        ].join(' ')}
        data-testid="run-stop-continue"
        disabled={continueRun.isPending}
        onClick={(event) => {
          event.stopPropagation()
          continueRun.mutate(runId)
        }}
        type="button"
      >
        {continueRun.isPending ? t('run.continuing') : t('run.continue')}
      </button>
      {error && (
        <Notice className="mt-2" role="alert" size="sm" tone="danger">
          {formErrorMessage(error, t('run.continueError'))}
        </Notice>
      )}
    </div>
  )
}

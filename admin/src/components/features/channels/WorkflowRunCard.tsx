import { useOpenRoute } from '../../../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { useRetryWorkflowRun } from '../../../facades/workflows/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useToasts } from '../../../providers/ToastProvider'

/**
 * W21 — the workflow run card. The worker stamps a start/finish/fail notice
 * message with
 * `metadata.workflowRun = { workflowRunId, installationId, status }` — the
 * same pattern as budget-stop notices (`metadata.runStop`). The failed card
 * offers Retry (a full re-run, which exists today) and a link to the run —
 * never Resume, which is Stage 2's partial-resume API and does not exist yet.
 */

const WorkflowRunCardSchema = z.object({
  installationId: z.string().uuid(),
  status: z.enum(['completed', 'failed']),
  workflowRunId: z.string().uuid(),
})

const readWorkflowRunCard = (
  metadata: Record<string, unknown> | undefined,
): z.infer<typeof WorkflowRunCardSchema> | null => {
  const parsed = WorkflowRunCardSchema.safeParse(metadata?.workflowRun)
  return parsed.success ? parsed.data : null
}

export const WorkflowRunCard = ({
  metadata, projectedReceipt = false,
}: {
  projectedReceipt?: boolean
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation('channels')
  const card = readWorkflowRunCard(metadata)
  const navigate = useOpenRoute()
  const retryRun = useRetryWorkflowRun()
  const { pushToast } = useToasts()

  if (!card) {
    return null
  }

  const openRun = (event: { stopPropagation: () => void }) => {
    event.stopPropagation()
    const params = new URLSearchParams({
      tab: 'workflows',
      installation: card.installationId,
      run: card.workflowRunId,
    })
    navigate(`/admin/automations?${params.toString()}`)
  }

  return (
    <div className="mt-2 flex items-center gap-2" data-testid="workflow-run-card">
      {!projectedReceipt && card.status === 'failed' ? (
        <button
          className={[
            'inline-flex h-8 items-center justify-center rounded-md px-3',
            'text-xs font-semibold',
            'bg-[var(--accent)] text-[var(--on-accent)]',
            'disabled:cursor-not-allowed disabled:opacity-50',
          ].join(' ')}
          data-testid="workflow-run-retry"
          disabled={retryRun.isPending}
          onClick={(event) => {
            event.stopPropagation()
            retryRun.mutate(
              { workflowRunId: card.workflowRunId },
              {
                onError: (error) =>
                  pushToast({ body: formErrorMessage(error, t('workflowRun.retryTitle')), title: t('workflowRun.retryTitle') }),
                onSuccess: () =>
                  pushToast({ body: t('workflowRun.retriedBody'), title: t('workflowRun.retriedTitle') }),
              },
            )
          }}
          type="button"
        >
          {retryRun.isPending ? t('workflowRun.retrying') : t('workflowRun.retry')}
        </button>
      ) : null}
      <button
        className="inline-flex h-8 items-center justify-center rounded-md border border-[color:var(--sep)] px-3 text-xs font-semibold text-[color:var(--tx2)]"
        data-testid="workflow-run-open"
        onClick={openRun}
        type="button"
      >
        {t('workflowRun.view')}
      </button>
    </div>
  )
}

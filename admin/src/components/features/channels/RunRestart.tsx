import { readRunRestart } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useRestartRun } from '../../../facades/runs/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { claimError } from '../../../lib/claimed-errors'
import { useToasts } from '../../../providers/ToastProvider'

export { readRunRestart }

/** Restart the original request after repairing its model connection. */
export const RunRestart = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation('channels')
  const runRestart = readRunRestart(metadata)
  const restartRun = useRestartRun()
  const { pushToast } = useToasts()

  if (!runRestart) return null

  return (
    <div className="mt-2">
      <button
        className={[
          'inline-flex h-11 items-center justify-center rounded-md px-3',
          'text-xs font-semibold',
          'bg-[var(--accent)] text-[var(--on-accent)]',
          'disabled:cursor-not-allowed disabled:opacity-50',
        ].join(' ')}
        data-testid="run-restart"
        disabled={restartRun.isPending}
        onClick={(event) => {
          event.stopPropagation()
          restartRun.mutate(runRestart.runId, {
            onError: (error) => {
              claimError(error)
              pushToast({ body: formErrorMessage(error, t('run.restartError')), title: t('run.restartError') })
            },
            onSuccess: () => {
              pushToast({ body: t('run.restartedBody'), title: t('run.restartedTitle') })
            },
          })
        }}
        type="button"
      >
        {restartRun.isPending ? t('run.restarting') : t('run.restart')}
      </button>
    </div>
  )
}

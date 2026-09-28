import { useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useCancelRun } from '../../facades/runs/hooks'

type RunStopButtonProps = {
  agentName: string
  runId: string
}

/**
 * Stop for a live run, drawn where a person watches it, and only while that
 * surface knows the run is live; dropping it when the run ends is what ends
 * "Stopping…". The thinking bubble carries it while the run streams (a
 * `running` run: the bubble goes at `stream.done`, which a suspension also
 * publishes). The agent's status pill carries it in every live state —
 * `pending`, `running`, `waiting_approval`, `waiting_input` — because the
 * status read names the current run in all four.
 *
 * Stop is cooperative — `POST /api/runs/:runId/cancel` flags a running run and
 * the loop ends it between model iterations and tool batches — so the press
 * cannot end the run on the spot. The pressed state holds until the caller
 * stops rendering this, and a refusal puts the control back with the
 * server's reason beside it.
 *
 * It is drawn as a media stop — a small square in a quiet rounded frame —
 * inside a hit target sized like the message actions: 26px under a mouse,
 * 44px under a finger (`.admin-run-stop-button` in `styles.css`).
 */
export const RunStopButton = ({ agentName, runId }: RunStopButtonProps) => {
  const { t } = useTranslation('common')
  const cancelRun = useCancelRun()
  // Keyed by run, not a boolean: a caller that keeps this mounted across two
  // runs (the agent header) must offer Stop again for the next one.
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const stopping = stoppingRunId === runId

  const stop = (event: MouseEvent<HTMLButtonElement>) => {
    // A feed row toggles its hover actions on a click that reaches it; a Stop
    // is its own affordance and must not do that too.
    event.stopPropagation()
    if (stopping) return
    setError(null)
    setStoppingRunId(runId)
    cancelRun.mutate(runId, {
      onError: () => {
        setStoppingRunId(null)
        // Mutation messages come from API/server implementations. Keep this
        // shared UI copy localizable instead of rendering English prose.
        setError(t('runStop.failed'))
      },
    })
  }

  return (
    <span className="inline-flex flex-shrink-0 items-center gap-1.5" data-testid="run-stop">
      {stopping ? (
        <span
          aria-live="polite"
          className="text-xs font-semibold text-[color:var(--tx3)]"
          data-testid="run-stop-pending"
        >
          {t('runStop.stopping')}
        </span>
      ) : null}
      {error ? (
        <span className="text-xs text-[color:var(--danger-text)]" role="alert">
          {error}
        </span>
      ) : null}
      <button
        aria-disabled={stopping ? 'true' : undefined}
        aria-label={stopping ? t('runStop.stoppingNamed', { name: agentName }) : t('runStop.stopNamed', { name: agentName })}
        className="admin-run-stop-button"
        data-testid="run-stop-button"
        onClick={stop}
        title={stopping ? t('runStop.stopping') : t('runStop.stop')}
        type="button"
      >
        <span aria-hidden="true" className="admin-run-stop-frame" data-testid="run-stop-frame">
          <span className="admin-run-stop-glyph" />
        </span>
      </button>
    </span>
  )
}

import { useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useCancelRun, usePauseRun } from '../../facades/runs/hooks'

type RunControlProps = {
  agentName: string
  runId: string
}

type RunControlKind = 'stop' | 'pause'

/** What each control says. Pause and Stop are one control with two meanings. */
const COPY: Record<RunControlKind, {
  act: string
  actNamed: string
  failed: string
  pending: string
  pendingNamed: string
}> = {
  pause: {
    act: 'runPause.pause',
    actNamed: 'runPause.pauseNamed',
    failed: 'runPause.failed',
    pending: 'runPause.pausing',
    pendingNamed: 'runPause.pausingNamed',
  },
  stop: {
    act: 'runStop.stop',
    actNamed: 'runStop.stopNamed',
    failed: 'runStop.failed',
    pending: 'runStop.stopping',
    pendingNamed: 'runStop.stoppingNamed',
  },
}

/**
 * Stop and Pause for a live run, drawn where a person watches it, and only
 * while that surface knows the run is live; dropping it when the run ends is
 * what ends "Stopping…" or "Pausing…". The thinking bubble carries both while
 * the run streams (a `running` run: the bubble goes at `stream.done`, which a
 * suspension also publishes). The agent's status pill carries Stop in every
 * live state — `pending`, `running`, `waiting_approval`, `waiting_input` —
 * because the status read names the current run in all four; only a working
 * run can be paused, so Pause is the bubble's alone.
 *
 * Both are cooperative. `POST /api/v1/agents/runs/:runId/cancel` and `…/pause` flag a
 * running run and the loop acts between model iterations and tool batches, so
 * the press cannot take effect on the spot. Stop abandons the run; Pause
 * writes a checkpoint and leaves a notice whose Continue, or a reply, carries
 * on from it. The pressed state holds until the caller stops rendering this,
 * and a refusal puts the control back with the reason beside it.
 *
 * Each is drawn as a media control — a small square or two bars in a quiet
 * rounded frame — inside a hit target sized like the message actions: 26px
 * under a mouse, 44px under a finger (`.admin-run-stop-button` in
 * `styles.css`).
 */
const RunControlButton = ({ agentName, kind, runId }: RunControlProps & { kind: RunControlKind }) => {
  const { t } = useTranslation('common')
  const cancelRun = useCancelRun()
  const pauseRun = usePauseRun()
  const copy = COPY[kind]
  // Keyed by run, not a boolean: a caller that keeps this mounted across two
  // runs (the agent header) must offer the control again for the next one.
  const [pendingRunId, setPendingRunId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pending = pendingRunId === runId

  const act = (event: MouseEvent<HTMLButtonElement>) => {
    // A feed row toggles its hover actions on a click that reaches it; a run
    // control is its own affordance and must not do that too.
    event.stopPropagation()
    if (pending) return
    setError(null)
    setPendingRunId(runId)
    const onError = () => {
      setPendingRunId(null)
      // Mutation messages come from API/server implementations. Keep this
      // shared UI copy localizable instead of rendering English prose.
      setError(t(copy.failed))
    }
    if (kind === 'pause') pauseRun.mutate(runId, { onError })
    else cancelRun.mutate(runId, { onError })
  }

  return (
    <span className="inline-flex flex-shrink-0 items-center gap-1.5" data-testid={`run-${kind}`}>
      {pending ? (
        <span
          aria-live="polite"
          className="text-xs font-semibold text-[color:var(--tx3)]"
          data-testid={`run-${kind}-pending`}
        >
          {t(copy.pending)}
        </span>
      ) : null}
      {error ? (
        <span className="text-xs text-[color:var(--danger-text)]" role="alert">
          {error}
        </span>
      ) : null}
      <button
        aria-disabled={pending ? 'true' : undefined}
        aria-label={t(pending ? copy.pendingNamed : copy.actNamed, { name: agentName })}
        className="admin-run-stop-button"
        data-testid={`run-${kind}-button`}
        onClick={act}
        title={t(pending ? copy.pending : copy.act)}
        type="button"
      >
        <span aria-hidden="true" className="admin-run-stop-frame" data-testid={`run-${kind}-frame`}>
          <span className={kind === 'pause' ? 'admin-run-pause-glyph' : 'admin-run-stop-glyph'} />
        </span>
      </button>
    </span>
  )
}

export const RunStopButton = (props: RunControlProps) => <RunControlButton {...props} kind="stop" />

/** Keeps the run's place: its notice carries Continue, and a reply resumes it too. */
export const RunPauseButton = (props: RunControlProps) => <RunControlButton {...props} kind="pause" />

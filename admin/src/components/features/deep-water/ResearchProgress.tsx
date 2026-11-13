import type { DeepWaterResearchRunView } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isResearchFinished, progressHeadline, sourcesFoundLabel } from './research-presentation'
import { useElapsed } from './useElapsed'
import { ResearchStages } from './ResearchStages'

/**
 * Where a running research stands, as DeepWater last said (Water plan
 * amendments-streaming S2): the phase in Nessie's words, DeepWater's own words
 * for the step, a bar when the step is countable, the sources found so far and
 * how long it has been running. The run view is refetched on every
 * `integration.run.updated` over the shared event stream, so this moves as
 * DeepWater pushes; the only timer here is the clock's display tick, which
 * fetches nothing. Shown by `ResearchRunOutcome`, so the card, a Knowledge ›
 * Research row and the brief dialog read the same.
 */
export const ResearchProgress = ({ run, summaryAction, reportAction }: {
  run: Pick<DeepWaterResearchRunView, 'progress' | 'startedAt' | 'status' | 'stages' | 'outputTier'>
  summaryAction?: ReactNode
  reportAction?: ReactNode
}) => {
  const { t } = useTranslation('deepWater')
  const { progress } = run
  const hasStages = Boolean(run.stages?.length)
  const live = !isResearchFinished(run.status)
  const elapsed = useElapsed(isResearchFinished(run.status) ? null : run.startedAt)
  const facts = [sourcesFoundLabel(progress?.sourcesFound ?? null), elapsed ? t('progress.runningFor', { time: elapsed }) : null]
    .filter((fact): fact is string => fact !== null)
  if (!hasStages && !progress && facts.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5" data-phase={progress?.phase ?? 'unknown'} data-testid="research-progress">
      {hasStages && run.stages ? (
        <ResearchStages stages={run.stages.filter((stage) => run.outputTier !== 'summary' || stage.id !== 'final_report')
          .map((stage) => ({ ...stage, label: t(`stages.labels.${stage.id}`), stateLabel: t(`stages.states.${stage.state}`),
            action: stage.id === 'summary' ? summaryAction : stage.id === 'final_report' ? reportAction : null }))} />
      ) : null}
      {live && progress ? (
        <>
          {!hasStages ? <p className="text-sm font-semibold text-[color:var(--tx)]">{progressHeadline(progress.phase)}</p> : null}
          <p aria-live="polite" aria-atomic="true" className="break-words text-sm text-[color:var(--tx2)]">{progress.note}</p>
          {progress.percent !== null ? (
            <div className="flex items-center gap-2">
              <span
                aria-label={t('progress.percentDone', { percent: progress.percent })}
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={progress.percent}
                className="h-1.5 w-full max-w-[16rem] overflow-hidden rounded-full bg-[color:var(--overlay)]"
                role="progressbar"
              >
                <span
                  className="block h-full bg-[color:var(--accent)] transition-[width] duration-500 motion-reduce:transition-none"
                  style={{ width: `${progress.percent}%` }}
                />
              </span>
              <span className="text-xs tabular-nums text-[color:var(--tx3)]">{progress.percent}%</span>
            </div>
          ) : null}
        </>
      ) : null}
      {facts.length > 0 ? (
        <p className="text-xs tabular-nums text-[color:var(--tx3)]" data-testid="research-progress-facts">
          {facts.join(' · ')}
        </p>
      ) : null}
    </div>
  )
}

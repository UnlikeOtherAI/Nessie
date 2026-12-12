import type { ReactNode } from 'react'
import type { DeepWaterResearchStage } from '@nessie/schemas'
import { Icon } from '../../primitives/icons/Icon'

export type ResearchStageState = DeepWaterResearchStage['state']
export type ResearchStage = {
  id: string
  label: string
  state: ResearchStageState
  stateLabel: string
  action?: ReactNode
}

/** The stages the server has actually reached; no elapsed-time estimate advances a row. */
export const ResearchStages = ({ stages }: { stages: ResearchStage[] }) => (
  <ol className="flex flex-col gap-1" data-testid="research-stages">
    {stages.map((stage) => (
      <li
        aria-current={stage.state === 'active' ? 'step' : undefined}
        className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
        data-stage={stage.id}
        data-state={stage.state}
        key={stage.id}
      >
        <span aria-hidden="true" className={stage.state === 'pending' || stage.state === 'skipped' || stage.state === 'stopped' ? 'text-[color:var(--tx3)]' : stage.state === 'failed' ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--accent)]'}>
          {stage.state === 'completed' ? <Icon name="check" /> : stage.state === 'active' ? (
            <Icon className="animate-spin motion-reduce:animate-none" name="loader" />
          ) : <Icon name={stage.state === 'failed' || stage.state === 'stopped' ? 'circleAlert' : 'clock'} />}
        </span>
        <span className={stage.state === 'pending' || stage.state === 'skipped' ? 'text-[color:var(--tx3)]' : 'text-[color:var(--tx)]'}>
          {stage.label}
          <span className="ml-2 text-xs text-[color:var(--tx3)]"><span className="sr-only">: </span>{stage.stateLabel}</span>
        </span>
        {stage.action ? <span className="ml-auto">{stage.action}</span> : null}
      </li>
    ))}
  </ol>
)

import type { ExecutorRecordResponse } from '@nessie/schemas'
import type { ExecutorAccessViewWithLocalMcp } from '../../../facades/executors/local-mcp'
import { computerStatusSentence } from '../../../lib/status-sentences'
import { Section } from '../../shared/PageBody'
import { ExecutorPermissionDetails } from './ExecutorReviewedPolicy'
import { executorProfilesLabel } from './executor-presentation'

type ExecutorOverviewPanelProps = {
  /** Undefined until the access read lands, or for a reader it does not answer. */
  access?: ExecutorAccessViewWithLocalMcp
  executor: ExecutorRecordResponse
  /** Whether a local model connection runs on this computer. */
  hasLocalModels: boolean
}

/**
 * Overview: whether the computer can take work, when it was last heard from,
 * and what it offers — the active permission set, in the same readable terms
 * its review showed, so "may an agent read my Downloads folder?" is answered
 * on the page rather than in a remembered approval.
 */
export const ExecutorOverviewPanel = ({ access, executor, hasLocalModels }: ExecutorOverviewPanelProps) => {
  const status = computerStatusSentence(executor.status)
  const active = [...(access?.descriptorRevisions ?? [])]
    .sort((left, right) => right.revision - left.revision)
    .find((revision) => revision.reviewStatus === 'active')

  return (
    <div className="grid gap-6" data-testid="executor-overview">
      <Section title="Status">
        <p className="text-sm text-[color:var(--tx2)]">{status.sentence}</p>
        {executor.lastSeenAt ? (
          <p className="text-xs text-[color:var(--tx3)]">
            Last heard from{' '}
            <time dateTime={executor.lastSeenAt}>{new Date(executor.lastSeenAt).toLocaleString()}</time>.
          </p>
        ) : null}
      </Section>
      <Section
        {...(active ? { description: `Set up for: ${executorProfilesLabel(executor)}.` } : {})}
        title="What it offers"
      >
        {active ? (
          <ExecutorPermissionDetails revision={active} />
        ) : (
          <p className="text-sm text-[color:var(--tx2)]">
            {access
              ? 'Nothing yet: what an agent may do on it is approved on the computer itself.'
              : 'Only its administrators can see exactly what it offers.'}
          </p>
        )}
        {hasLocalModels ? (
          <p className="text-sm text-[color:var(--tx2)]">
            It also runs AI models of its own; Local models in the Computer menu shows them.
          </p>
        ) : null}
      </Section>
    </div>
  )
}

import { useState } from 'react'
import { ChatCardShell } from '../../src/components/features/channels/ChatCardShell'
import { StreamingMarkdown } from '../../src/components/features/channels/StreamingMarkdown'
import { ResearchStages, type ResearchStage } from '../../src/components/features/deep-water/ResearchStages'
import { Pill } from '../../src/components/primitives/Pill'
import { Dialog } from '../../src/components/shared/Dialog'

const LABELS = ['Setup', 'Search', 'Research', 'Compile summary', 'Compile final report']
const IDS = ['setup', 'search', 'research', 'summary', 'final_report']
const ACTIVE_LABELS = ['Setting up', 'Searching', 'Researching', 'Compiling summary', 'Compiling final report']
const SUMMARY = '# Heat pumps in Victorian terraced houses\n\n'
  + 'A heat pump can work well when the house is insulated and the radiators are sized for lower temperatures. '
  + 'Compare the installation quote with the likely running cost before choosing.\n\n'
  + '| Decision | Check first |\n| --- | --- |\n| Installation | Heat-loss survey |\n| Running cost | Tariff and insulation |'

/** Query-selected mock stages only: this preview never starts or advances a real research. */
export const ResearchStagesPreview = ({ state }: { state: string }) => {
  const [document, setDocument] = useState<'summary' | 'report' | null>(null)
  const summaryOnly = state === 'summary-only'
  const completed = state === 'completed' || summaryOnly
  const stopped = state === 'failed' || state === 'cancelled'
  const index = state === 'setup' ? 0 : state === 'search' ? 1 : state === 'research' ? 2 : state === 'summary' ? 3 : 4
  const badge = state === 'cancelled' ? 'Cancelled' : state === 'failed' ? 'Stopped'
    : completed ? 'Finished' : ACTIVE_LABELS[index]
  const stoppedState = state === 'cancelled' ? 'stopped' : 'failed'
  const stages: ResearchStage[] = LABELS.slice(0, summaryOnly ? 4 : 5).map((label, position) => ({
    id: IDS[position]!,
    label,
    state: state === 'overlap' && position >= 3 ? 'active'
      : completed || position < index ? 'completed' : position === index ? stopped ? stoppedState : 'active' : 'pending',
    stateLabel: state === 'overlap' && position >= 3 ? 'In progress'
      : completed || position < index ? 'Completed' : position === index ? stopped ? 'Stopped' : 'In progress' : 'Not started',
    action: (position === 3 && (index > 3 || completed) && state !== 'overlap') || (position === 4 && completed) ? (
      <button
        className="admin-button admin-button-secondary admin-button-compact min-h-11"
        onClick={() => setDocument(position === 3 ? 'summary' : 'report')}
        type="button"
      >
        {position === 3 ? 'Open summary' : 'Open final report'}
      </button>
    ) : null,
  }))
  return (
    <main className="mx-auto max-w-3xl p-[var(--page-gutter)]" data-testid="research-stage-preview">
      <ChatCardShell testId="research-card">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase text-[color:var(--tx3)]">DeepWater research</span>
            <Pill size="sm" tone={stopped ? 'warning' : completed ? 'success' : 'accent'} uppercase={false}>
              {badge}
            </Pill>
          </div>
          <p className="text-sm font-semibold text-[color:var(--tx)]">Heat pumps in Victorian terraced houses</p>
          <ResearchStages stages={stages} />
        </div>
      </ChatCardShell>
      <Dialog onClose={() => setDocument(null)} open={document !== null} title={document === 'report' ? 'Final report' : 'Summary'}>
        <StreamingMarkdown cursor={0} markdown={SUMMARY} streaming={false} />
      </Dialog>
    </main>
  )
}

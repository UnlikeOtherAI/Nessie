import type { ReactNode } from 'react'
import { DataTable } from '../../../shared/DataTable'
import { ago, AUTOMATION_STATE, doerText, inTime, KindMark, OUTCOME, StatePill } from './automation-parts'
import { START_KINDS, type AutomationSummary } from './automations-home-model'

type AutomationsTableProps = {
  automations: AutomationSummary[]
  empty: ReactNode
  now: number
  onOpen: (id: string) => void
}

/** "5 h ago · Done", or "Missed 12 h ago" for a run that was due and never started. */
const lastRunText = (automation: AutomationSummary, now: number): string => {
  const last = automation.lastRun
  if (!last) return 'Not run yet'
  return last.outcome === 'skipped' ? `Missed ${ago(last.at, now)}`
    : `${ago(last.at, now)} · ${OUTCOME[last.outcome].label}`
}

const lastRunTone = (automation: AutomationSummary): string =>
  automation.lastRun?.outcome === 'failed' ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx2)]'

const accessText = (automation: AutomationSummary, verb = 'Uses'): string =>
  automation.owner.you ? `${verb} your access` : `${verb} ${automation.owner.name}’s access`

/**
 * One table for every automation in the team. Each row answers the three
 * questions a person opens this page with: what starts it, who does the work
 * and with whose access, and whether the last run worked. Everything else is
 * on the automation's own page. A phone keeps all three, in the name's cell.
 */
export const AutomationsTable = ({ automations, empty, now, onOpen }: AutomationsTableProps) => (
  <DataTable
    columns={[
      { key: 'automation', header: 'Automation', render: (automation) => (
        <span className="flex min-w-0 items-center gap-3">
          <KindMark icon={START_KINDS[automation.start.kind].icon} />
          <span className="grid min-w-0 gap-0.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate font-medium text-[color:var(--tx)]">{automation.name}</span>
              <StatePill word={AUTOMATION_STATE[automation.state]} />
            </span>
            <span className="text-xs text-[color:var(--tx3)]">{automation.start.text}</span>
            <span className="text-xs text-[color:var(--tx3)] sm:hidden">
              {doerText(automation.doer)} · {accessText(automation, 'uses')}
            </span>
            <span className={`text-xs sm:hidden ${lastRunTone(automation)}`}>
              Last run: {lastRunText(automation, now)}
            </span>
          </span>
        </span>
      ) },
      { key: 'doer', header: 'Who does it', secondary: true, width: '12rem', render: (automation) => (
        <span className="grid gap-0.5">
          <span className="text-sm text-[color:var(--tx2)]">{doerText(automation.doer)}</span>
          <span className="text-xs text-[color:var(--tx3)]">{accessText(automation)}</span>
        </span>
      ) },
      { key: 'last', header: 'Last run', secondary: true, width: '9rem', render: (automation) => (
        <span className="grid gap-0.5">
          <span className={`text-sm ${lastRunTone(automation)}`}>{lastRunText(automation, now)}</span>
          {automation.state === 'on' && automation.nextRunAt ? (
            <span className="text-xs text-[color:var(--tx3)]">Next {inTime(automation.nextRunAt, now)}</span>
          ) : null}
        </span>
      ) },
    ]}
    empty={empty}
    expandable={false}
    label="Automations"
    layout="fixed"
    onRowClick={(automation) => onOpen(automation.id)}
    rowActionLabel={(automation) => `Open ${automation.name}`}
    rowKey={(automation) => automation.id}
    rows={automations}
  />
)

import { useState } from 'react'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import { FirstStep, KindMark, OthersHeading } from './automation-parts'
import { hasOwn, START_KINDS, START_ORDER, type AutomationSummary, type StartKind } from './automations-home-model'
import { AutomationsTable } from './AutomationsTable'

type Filter = 'all' | 'stopped' | 'yours'

type AutomationsTabProps = {
  automations: AutomationSummary[]
  now: number
  onNew: (kind?: StartKind) => void
  onOpen: (id: string) => void
}

/** What can start an automation, as the first step itself: pressing one opens New automation on it. */
const StartChoices = ({ onNew }: { onNew: (kind: StartKind) => void }) => (
  <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
    {START_ORDER.map((kind) => (
      <li className="grid" key={kind}>
        <button className="flex min-h-[44px] items-start gap-3 rounded-xl border border-[color:var(--sep)] p-4 text-left
          hover:border-[color:var(--accent)] hover:bg-[color:var(--overlay-weak)]" onClick={() => onNew(kind)}
          type="button">
          <KindMark icon={START_KINDS[kind].icon} />
          <span className="grid gap-1">
            <span className="text-sm font-medium text-[color:var(--tx)]">{START_KINDS[kind].label}</span>
            <span className="text-xs text-[color:var(--tx3)]">{START_KINDS[kind].example}</span>
          </span>
        </button>
      </li>
    ))}
  </ul>
)

/**
 * The Automations tab. Someone with none of their own lands on what can start
 * one, as buttons; the team's automations sit below, marked as other people's.
 * Someone with their own lands on their own, with anything that needs fixing
 * said first; everyone's is one press away.
 */
export const AutomationsTab = ({ automations, now, onNew, onOpen }: AutomationsTabProps) => {
  const [filter, setFilter] = useState<Filter>('yours')
  const broken = automations.filter((automation) => automation.state === 'stopped')
  const yours = automations.filter((automation) => automation.owner.you)

  if (!hasOwn(automations)) {
    return (
      <>
        <FirstStep
          text={'An automation starts an agent at set times or when something happens, without anyone asking it '
            + 'in chat. What should start yours?'}
          title="Have an agent do something by itself"
        >
          <StartChoices onNew={onNew} />
        </FirstStep>
        {automations.length ? (
          <>
            <OthersHeading
              text={'These use the access of the person who set them up. Open one to see what it does. Yours will '
                + 'be listed here too.'}
              title={`Set up by other people in your team (${automations.length})`}
            />
            <AutomationsTable automations={automations} empty={null} now={now} onOpen={onOpen} />
          </>
        ) : null}
      </>
    )
  }

  const rows = filter === 'yours' ? yours : filter === 'stopped' ? broken : automations
  const first = broken[0]
  return (
    <>
      {first ? (
        <Notice tone="warning">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {broken.length === 1
                ? <><strong>{first.name} needs fixing.</strong> {first.stoppedBecause}</>
                : <><strong>{broken.length} automations need fixing.</strong> Each one says why it stopped.</>}
            </span>
            <button className="admin-button admin-button-secondary" type="button"
              onClick={() => (broken.length === 1 ? onOpen(first.id) : setFilter('stopped'))}>
              {broken.length === 1 ? 'See how to fix it' : 'Show them'}
            </button>
          </span>
        </Notice>
      ) : null}
      <TabBar
        ariaLabel="Show automations"
        items={[
          { count: yours.length, label: 'Yours', value: 'yours' as const },
          { count: automations.length, label: 'Everyone’s', value: 'all' as const },
          ...(broken.length ? [{ count: broken.length, label: 'Needs fixing', value: 'stopped' as const }] : []),
        ]}
        onChange={setFilter}
        role="radiogroup"
        value={filter}
      />
      <AutomationsTable automations={rows} empty="Nothing here." now={now} onOpen={onOpen} />
    </>
  )
}

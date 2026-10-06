import { Pill, type PillTone } from '../../../primitives/Pill'
import { Icon } from '../../../primitives/icons'
import { Section } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'
import type { ComputerDetail, ComputerSession } from './computers-home-model'
import { lastSeen } from './ComputersTable'

const STATUS: Record<ComputerSession['status'], { label: string; tone: PillTone }> = {
  done: { label: 'Finished', tone: 'muted' },
  failed: { label: 'Stopped with an error', tone: 'danger' },
  waiting: { label: 'Waiting for the agent', tone: 'warning' },
  working: { label: 'Working', tone: 'success' },
}

/**
 * Sessions: the terminals and coding assistants agents opened on this
 * computer. A person can watch one live and let named people watch too; only
 * the agent types. Running first, then what ran before.
 */
export const ComputerSessionsTab = ({ computer, now }: { computer: ComputerDetail; now: number }) => {
  const running = computer.sessions.filter((session) => session.status === 'working' || session.status === 'waiting')
  const earlier = computer.sessions.filter((session) => !running.includes(session))
  const table = (rows: ComputerSession[], empty: string) => (
    <DataTable
      columns={[
        { key: 'session', header: 'Session', render: (session) => (
          <span className="grid min-w-0 gap-0.5">
            <span className="flex items-center gap-2">
              <span className="truncate font-medium text-[color:var(--tx)]">{session.title}</span>
              <Pill height="control" tone={STATUS[session.status].tone} uppercase={false}>{STATUS[session.status].label}</Pill>
            </span>
            <span className="truncate text-xs text-[color:var(--tx3)]">
              {session.agent} · {session.program} · started {lastSeen(session.startedAt, now)}
              {session.viewers.length ? ` · ${session.viewers.join(', ')} can watch` : ''}
            </span>
          </span>
        ) },
        { key: 'watch', header: '', width: '7rem', align: 'right', render: () => (
          <span className="inline-flex items-center gap-1 text-sm text-[color:var(--lnk)]">
            Watch <Icon name="chevronRight" size="sm" />
          </span>
        ) },
      ]}
      empty={<p className="py-8 text-center text-sm text-[color:var(--tx3)]">{empty}</p>}
      expandable={false}
      label="Sessions"
      layout="fixed"
      onRowClick={() => undefined}
      rowActionLabel={(session) => `Watch ${session.title}`}
      rowKey={(session) => session.id}
      rows={rows}
    />
  )
  return (
    <div className="grid gap-8">
      <Section
        description="A session is a terminal or coding assistant an agent opened here. You can watch it live and let named people watch too; only the agent types."
        title="Running now"
      >
        {table(running, `Nothing is running on ${computer.name} right now.`)}
      </Section>
      <Section title="Earlier">
        {table(earlier, 'No sessions yet.')}
      </Section>
    </div>
  )
}

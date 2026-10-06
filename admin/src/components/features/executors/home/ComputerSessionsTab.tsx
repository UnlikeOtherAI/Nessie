import { Pill, type PillTone } from '../../../primitives/Pill'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import type { ComputerDetail, ComputerSession } from './computer-page-model'
import { useComputerWords } from './computer-presentation'

const STATUS: Record<ComputerSession['status'], { label: string; tone: PillTone }> = {
  done: { label: 'Finished', tone: 'muted' },
  failed: { label: 'Stopped with an error', tone: 'danger' },
  waiting: { label: 'Waiting for the agent', tone: 'warning' },
  working: { label: 'Working', tone: 'success' },
}

const SessionRow = ({ now, session }: { now: number; session: ComputerSession }) => {
  const words = useComputerWords()
  return <Row
    onClick={() => undefined}
    subtitle={[
      `${session.agent} · ${session.program}`,
      `started ${words.ago(session.startedAt, now)}`,
      session.viewers.length ? `${session.viewers.join(', ')} can watch` : null,
      session.status === 'failed' ? 'open it to see why' : null,
    ].filter(Boolean).join(' · ')}
    title={
      <span className="flex items-center gap-2">
        <span className="truncate">{session.title}</span>
        <Pill height="control" tone={STATUS[session.status].tone} uppercase={false}>{STATUS[session.status].label}</Pill>
      </span>
    }
  />
}

/**
 * Sessions: the command windows and coding tools agents opened on this
 * computer, running first, then earlier ones; and the agents using the
 * computer's apps for someone right now. A person can watch a session live and
 * let named people watch too; only the agent can type.
 */
type ComputerSessionsTabProps = { computer: ComputerDetail; mine: boolean; now: number }

export const ComputerSessionsTab = ({ computer, mine, now }: ComputerSessionsTabProps) => {
  const running = computer.sessions.filter((session) => session.status === 'working' || session.status === 'waiting')
  const earlier = computer.sessions.filter((session) => !running.includes(session))
  return (
    <div className="grid gap-8">
      <Section
        description="A session is a command window or coding tool an agent opened here. Open one to watch it live; only the agent can type."
        title="Running now"
      >
        {running.length ? (
          <RowList label="Sessions running now">
            {running.map((session) => <SessionRow key={session.id} now={now} session={session} />)}
          </RowList>
        ) : <p className="text-sm text-[color:var(--tx3)]">Nothing is running on {computer.name} right now.</p>}
      </Section>
      {mine ? (
        <Section description="Agents using this computer’s apps for someone, in one conversation, until the time shown." title="Apps in use">
          {computer.inUse.length ? (
            <RowList label="Apps in use">
              {computer.inUse.map((lease) => (
                <Row
                  key={`${lease.agent}-${lease.person}`}
                  subtitle={`for ${lease.person} in ${lease.conversation} · until ${lease.until}`}
                  title={lease.agent}
                  trailing={<button className="admin-button admin-button-secondary" type="button">End</button>}
                />
              ))}
            </RowList>
          ) : <p className="text-sm text-[color:var(--tx3)]">Nobody is using its apps right now.</p>}
        </Section>
      ) : null}
      <Section description="Open one to read what happened." title="Earlier">
        {earlier.length ? (
          <RowList label="Earlier sessions">
            {earlier.map((session) => <SessionRow key={session.id} now={now} session={session} />)}
          </RowList>
        ) : <p className="text-sm text-[color:var(--tx3)]">No sessions yet.</p>}
      </Section>
    </div>
  )
}

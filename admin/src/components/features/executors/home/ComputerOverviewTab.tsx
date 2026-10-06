import { Icon, type IconName } from '../../../primitives/icons'
import { Section } from '../../../shared/PageBody'
import type { ComputerTab } from './ComputerPage'
import type { ComputerDetail } from './computer-page-model'
import { useComputerWords } from './computer-presentation'

type ComputerOverviewTabProps = {
  computer: ComputerDetail
  mine: boolean
  now: number
  onShowTab: (tab: ComputerTab) => void
  teamName: string
}

type AllowedListProps = { icon: IconName; items: string[]; label: string; none: string }

const AllowedList = ({ icon, items, label, none }: AllowedListProps) => (
  <div className="flex items-start gap-3">
    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay-weak)]
      text-[color:var(--tx3)]">
      <Icon name={icon} size="sm" />
    </span>
    <div className="grid min-w-0 gap-0.5">
      <span className="text-sm font-medium text-[color:var(--tx)]">{label}</span>
      {items.length ? (
        <span className="break-words font-mono text-xs text-[color:var(--tx2)]">{items.join('  ·  ')}</span>
      ) : (
        <span className="text-xs text-[color:var(--tx3)]">{none}</span>
      )}
    </div>
  </div>
)

/**
 * Overview: whether an agent can use it right now, what the owner allowed on
 * the machine (set there, shown here), and the two decisions made on this
 * page, each a link to its tab.
 */
export const ComputerOverviewTab = ({ computer, mine, now, onShowTab, teamName }: ComputerOverviewTabProps) => {
  const words = useComputerWords()
  const presence = words.presence(computer.presence)
  const nothingAllowed = Object.values(computer.allowed).every((items) => items.length === 0)
  const link = 'text-[color:var(--lnk)] hover:underline'
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid content-start gap-8">
        <Section title="Right now">
          <p className="text-sm text-[color:var(--tx2)]">
            <strong className="text-[color:var(--tx)]">{presence.label}.</strong> {presence.title}
            {computer.presence === 'online' ? '' : ` Last seen ${words.ago(computer.lastSeenAt, now)}.`}
          </p>
          <p className="text-sm text-[color:var(--tx2)]">
            {computer.running === 0 ? 'No session is running on it.'
              : computer.running === 1 ? 'One session is running on it.' : `${computer.running} sessions are running on it.`}{' '}
            <button className={link} onClick={() => onShowTab('sessions')} type="button">See sessions</button>
          </p>
        </Section>
        <Section description="Set in Nessie. Change it here." title="Set in Nessie">
          <ul className="grid gap-2 text-sm text-[color:var(--tx2)]">
            <li>
              <strong className="text-[color:var(--tx)]">Name:</strong> {computer.name}.{' '}
              {mine ? <button className={link} type="button">Rename</button> : null}
            </li>
            <li>
              <strong className="text-[color:var(--tx)]">Agents that may use it:</strong>{' '}
              {computer.agents.length ? computer.agents.join(', ') : 'none yet'}.{' '}
              {mine ? <button className={link} onClick={() => onShowTab('agents')} type="button">Choose agents</button> : null}
            </li>
            <li>
              <strong className="text-[color:var(--tx)]">Who can use it:</strong>{' '}
              {computer.sharing.everyoneInTeam ? `everyone in ${teamName}`
                : computer.sharing.people.length
                  ? `you and ${computer.sharing.people.map((entry) => entry.name).join(', ')}` : 'only you'}
              {computer.sharing.projects.length ? `, and project ${computer.sharing.projects.join(', ')}` : ''}.{' '}
              {mine ? <button className={link} onClick={() => onShowTab('people')} type="button">Change</button> : null}
            </li>
          </ul>
        </Section>
      </div>
      <Section
        description={`Set on ${computer.name} itself, in Nessie Computer. You cannot change these from Nessie.`}
        title={`Set on ${computer.name}`}
      >
        {nothingAllowed ? (
          <p className="text-sm text-[color:var(--tx2)]">
            Nothing yet. Open Nessie Computer on {computer.name} and allow folders, programs or websites there; this
            page updates by itself.
          </p>
        ) : (
          <div className="grid gap-4">
            <AllowedList icon="folder" items={computer.allowed.folders} label="Folders agents may read" none="No folders yet" />
            <AllowedList icon="play" items={computer.allowed.programs} label="Programs agents may run (command-line tools)" none="No programs yet" />
            <AllowedList icon="eye" items={computer.allowed.websites} label="Websites agents may use" none="No websites yet" />
            <AllowedList icon="apps" items={computer.allowed.apps} label="Apps agents may use (with windows)" none="No apps yet" />
            {computer.models.length ? (
              <AllowedList icon="aiModels" items={computer.models} label="AI that runs on this computer" none="" />
            ) : null}
          </div>
        )}
      </Section>
    </div>
  )
}

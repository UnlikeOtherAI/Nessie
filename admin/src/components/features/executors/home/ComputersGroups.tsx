import { Pill, type PillTone } from '../../../primitives/Pill'
import { Icon } from '../../../primitives/icons'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { OsGlyph } from './computer-glyphs'
import { OS_LABELS, type ComputerPresence, type ComputerSummary, type ComputersHomeData } from './computers-home-model'

const PRESENCE: Record<ComputerPresence, { label: string; tone: PillTone }> = {
  offline: { label: 'Offline', tone: 'muted' },
  online: { label: 'Online', tone: 'success' },
  paused: { label: 'Turned off', tone: 'warning' },
}

const heardFrom = (iso: string | undefined, now: number): string => {
  if (!iso) return 'not heard from yet'
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'heard from just now'
  if (minutes < 60) return `heard from ${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `heard from ${hours} h ago`
  return `heard from ${Math.round(hours / 24)} days ago`
}

type ComputerRowProps = { computer: ComputerSummary; now: number; path: (id: string) => string }

const ComputerRow = ({ computer, now, path }: ComputerRowProps) => {
  const presence = PRESENCE[computer.presence]
  const facts = [
    OS_LABELS[computer.os],
    heardFrom(computer.lastSeenAt, now),
    computer.sharedBy ? `shared by ${computer.sharedBy}` : computer.via,
  ].filter(Boolean).join(' · ')
  return (
    <Row
      href={path(computer.id)}
      leading={
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]">
          <OsGlyph className="h-4 w-4" os={computer.os} />
        </span>
      }
      subtitle={
        <span className="grid gap-0.5">
          <span>{facts}</span>
          <span className={computer.agents.length ? '' : 'text-[color:var(--warning-text)]'}>
            {computer.agents.length ? `Agents: ${computer.agents.join(', ')}` : 'No agent may use it yet'}
          </span>
        </span>
      }
      title={
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">{computer.name}</span>
          <Pill height="control" tone={presence.tone} uppercase={false}>{presence.label}</Pill>
        </span>
      }
      trailing={
        <>
          {computer.liveSessions > 0 ? (
            <span className="hidden text-xs text-[color:var(--tx3)] sm:inline">
              {computer.liveSessions === 1 ? '1 live session' : `${computer.liveSessions} live sessions`}
            </span>
          ) : null}
          <Icon className="text-[color:var(--tx3)]" name="chevronRight" size="sm" />
        </>
      }
    />
  )
}

type ComputersGroupsProps = {
  data: ComputersHomeData
  now?: number
  path: (id: string) => string
  teamName: string
}

/**
 * The computers, in the three groups a person thinks in: the ones they set up,
 * the ones someone let them use, and the team's shared machines. A group with
 * nothing in it is not drawn; an empty "yours" is the home's first-time state
 * and is said by the page, not by an empty list.
 */
export const ComputersGroups = ({ data, now = Date.now(), path, teamName }: ComputersGroupsProps) => {
  const groups = [
    {
      description: 'You set these up. You choose their agents and who may use them.',
      rows: data.yours, title: 'Your computers',
    },
    {
      description: 'Other people let you use these for your own work.',
      rows: data.sharedWithYou, title: 'Shared with you',
    },
    {
      description: `Everyone in ${teamName} can use these, for example a build machine.`,
      rows: data.team, title: 'Team computers',
    },
  ].filter((group) => group.rows.length > 0)
  if (groups.length === 0) return null
  return (
    <div className="grid gap-8">
      {groups.map((group) => (
        <Section description={group.description} key={group.title} title={group.title}>
          <RowList label={group.title}>
            {group.rows.map((computer) => <ComputerRow computer={computer} key={computer.id} now={now} path={path} />)}
          </RowList>
        </Section>
      ))}
    </div>
  )
}

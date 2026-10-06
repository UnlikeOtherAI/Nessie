import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { OsGlyph } from './computer-glyphs'
import type { ComputerSummary } from './computers-home-model'
import { useComputerWords } from './computer-presentation'

type ComputersTableProps = {
  computers: ComputerSummary[]
  empty: React.ReactNode
  now: number
  onOpen: (id: string) => void
  teamName: string
}

/**
 * One table for every computer the reader may use. The Access column is what
 * used to be three groups: yours, shared by a person, the team's or a
 * project's. Status, agents and what is running sit beside the name so the
 * question "can an agent use it now?" is answered without opening the row.
 */
export const ComputersTable = ({ computers, empty, now, onOpen, teamName }: ComputersTableProps) => {
  const words = useComputerWords()
  return <DataTable
    columns={[
      { key: 'computer', header: 'Computer', render: (computer) => {
        const presence = words.presence(computer.presence)
        return (
          <span className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)]
              text-[color:var(--tx2)]">
              <OsGlyph className="h-4 w-4" os={computer.os} />
            </span>
            <span className="grid min-w-0 gap-0.5">
              <span className="flex items-center gap-2">
                <span className="truncate font-medium text-[color:var(--tx)]">{computer.name}</span>
                <Pill height="control" title={presence.title} tone={presence.tone} uppercase={false}>{presence.label}</Pill>
              </span>
              <span className="whitespace-normal text-xs text-[color:var(--tx3)]">
                {words.os(computer.os)}
                {computer.presence === 'online' ? '' : ` · last seen ${words.ago(computer.lastSeenAt, now)}`}
                <span className="sm:hidden"> · {words.access(computer.access, teamName)}</span>
              </span>
              <span className="whitespace-normal text-xs text-[color:var(--tx3)] sm:hidden">
                {computer.agents.length ? `Agents: ${computer.agents.join(', ')}` : 'No agent yet'}
              </span>
            </span>
          </span>
        )
      } },
      { key: 'access', header: 'Access', secondary: true, width: '9rem',
        render: (computer) => (
          <span className="whitespace-normal text-sm text-[color:var(--tx2)]">{words.access(computer.access, teamName)}</span>
        ) },
      { key: 'agents', header: 'Agents', secondary: true, width: '9rem', render: (computer) => computer.agents.length ? (
        <span className="whitespace-normal text-sm text-[color:var(--tx2)]">{computer.agents.join(', ')}</span>
      ) : (
        <span className={`whitespace-normal text-sm ${computer.access.kind === 'yours' ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]'}`}>
          {computer.access.kind === 'yours' ? 'None yet — open it to choose' : 'None'}
        </span>
      ) },
      { key: 'running', header: 'Sessions', secondary: true, width: '5.5rem', align: 'right',
        render: (computer) => <span className="text-sm text-[color:var(--tx2)]">
          {computer.running === 0 ? '—' : computer.running === 1 ? '1 running' : `${computer.running} running`}
        </span> },
    ]}
    empty={empty}
    expandable={false}
    label="Computers"
    layout="fixed"
    onRowClick={(computer) => onOpen(computer.id)}
    rowActionLabel={(computer) => `Open ${computer.name}`}
    rowKey={(computer) => computer.id}
    rows={computers}
  />
}

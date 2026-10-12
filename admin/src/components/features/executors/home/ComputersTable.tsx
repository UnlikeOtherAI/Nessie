import { useTranslation } from 'react-i18next'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { OsGlyph } from './computer-glyphs'
import type { ComputerSummary } from './computers-home-model'
import { useComputerWords } from './computer-presentation'

type ComputersTableProps = {
  computers: ComputerSummary[]
  empty: React.ReactNode
  loading?: boolean
  now: number
  onOpen: (id: string) => void
  /** Warms the computer's page as a finger or pointer arrives on its row. */
  onPrewarm: (id: string) => void
  teamName: string
}

/**
 * One table for every computer the reader may use, in the Computers home and
 * a project's Settings › Computers alike. The Access column is what used to be
 * three groups: yours, shared by a person, the team's or a project's. Status
 * and what is running sit beside the name so "can it be used now?" is
 * answered without opening the row.
 */
export const ComputersTable = ({
  computers, empty, loading = false, now, onOpen, onPrewarm, teamName,
}: ComputersTableProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  return <DataTable
    columns={[
      { key: 'computer', header: t('table.computer'), render: (computer) => {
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
                {computer.presence === 'online' ? ''
                  : ` · ${t('table.lastSeen', { when: words.ago(computer.lastSeenAt, now) })}`}
                <span className="@3xl:hidden">
                  {' · '}{words.access(computer.access, teamName)}
                  {computer.running > 0 ? ` · ${t('table.running', { count: computer.running })}` : ''}
                </span>
              </span>
            </span>
          </span>
        )
      } },
      { key: 'access', header: t('table.access'), hideWhenNarrow: true, width: '11rem',
        render: (computer) => (
          <span className="whitespace-normal text-sm text-[color:var(--tx2)]">{words.access(computer.access, teamName)}</span>
        ) },
      { key: 'running', header: t('table.sessions'), hideWhenNarrow: true, width: '6.5rem', align: 'right',
        render: (computer) => <span className="text-sm text-[color:var(--tx2)]">
          {computer.running === 0 ? '—' : t('table.running', { count: computer.running })}
        </span> },
    ]}
    empty={empty}
    expandable={false}
    label={t('table.label')}
    layout="fixed"
    loading={loading}
    onRowClick={(computer) => onOpen(computer.id)}
    onRowPrewarm={(computer) => onPrewarm(computer.id)}
    rowActionLabel={(computer) => t('table.open', { name: computer.name })}
    rowKey={(computer) => computer.id}
    rows={computers}
  />
}

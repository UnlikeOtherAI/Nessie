import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { OsGlyph } from './computer-glyphs'
import { ComputerAccessControl } from './ComputerAccessControl'
import { presenceIsConnected, type ComputerSummary } from './computers-home-model'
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
  teamId?: string
}

/**
 * One table for every computer the reader may use, in the Computers home and
 * a project's Settings › Computers alike. Access says who can use it and is a
 * menu for computer administrators; other readers see how it was shared with them. Status
 * and what is running sit beside the name so "can it be used now?" is
 * answered without opening the row.
 */
export const ComputersTable = ({
  computers, empty, loading = false, now, onOpen, onPrewarm, teamId, teamName,
}: ComputersTableProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  return <DataTable
    columns={[
      { key: 'computer', header: t('table.computer'), render: (computer) => {
        const presence = words.presence(computer.presence)
        return (
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)]
              text-[color:var(--tx2)]">
              <OsGlyph className="h-4 w-4" os={computer.os} />
            </span>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 max-w-full truncate font-medium text-[color:var(--tx)]">{computer.name}</span>
                <Pill height="control" title={presence.title} tone={presence.tone} uppercase={false}>{presence.label}</Pill>
                {computer.syncing ? (
                  <span className="shrink-0 text-[color:var(--tx3)]" data-computer-syncing>
                    <Icon name="refresh" size="sm" title={t('table.syncing')} />
                  </span>
                ) : null}
              </span>
              <span className="whitespace-normal text-xs text-[color:var(--tx3)]">
                {words.os(computer.os)}
                {presenceIsConnected(computer.presence) ? ''
                  : ` · ${t('table.lastSeen', { when: words.ago(computer.lastSeenAt, now) })}`}
                <span className="@3xl:hidden">
                  {computer.running > 0 ? ` · ${t('table.running', { count: computer.running })}` : ''}
                </span>
              </span>
              <div className="mt-1 @3xl:hidden">
                <ComputerAccessControl computer={computer} key={`${teamId}:${computer.id}`} teamId={teamId} teamName={teamName} />
              </div>
            </div>
          </div>
        )
      } },
      { key: 'access', header: t('table.access'), hideWhenNarrow: true, width: '13rem',
        render: (computer) => <ComputerAccessControl computer={computer} key={`${teamId}:${computer.id}`}
          teamId={teamId} teamName={teamName} /> },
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

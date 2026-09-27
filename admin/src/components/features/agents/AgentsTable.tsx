import type { AgentRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { usePrewarm } from '../../../navigation/prewarm'
import { Skeleton } from '../../primitives/Skeleton'
import { ExpandableTable } from '../../shared/ExpandableTable'
import { AgentListRow } from './AgentListRow'

type AgentsTableProps = {
  agents: AgentRecord[]
  emptyMessage: string
  isLoading: boolean
  /** Omitted on a read-only tier (the system agents), where nothing deletes. */
  onDelete?: (agent: AgentRecord) => void
  /** Opens a conversation with the agent — the list's way to talk to it. */
  onMessage: (agent: AgentRecord) => void
  onOpen: (agentId: string) => void
  token: string | null
}

const SKELETON_ROWS = 4
// Avatar, agent, owner, message, delete, chevron.
const COLUMN_COUNT = 6

const TableFrame = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation('agents')
  return (
  <ExpandableTable
    className="overflow-hidden rounded-xl border border-[color:var(--sep)]"
    expandable={false}
    label={t('table.label')}
  >
    {/* A list, not a data grid: each cell carries its own width and the name
        takes the rest, so `data-layout="fixed"` lifts the shared viewport's
        10rem floor that pushed a row's actions off a phone's edge. */}
    <table className="agents-table w-full border-collapse" data-layout="fixed">{children}</table>
  </ExpandableTable>
  )
}

const HeaderRow = () => {
  const { t } = useTranslation('agents')
  return (
  <thead>
    <tr className="border-b border-[color:var(--sep)]">
      <th
        className="px-4 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--tx3)]"
        colSpan={COLUMN_COUNT}
        scope="col"
      >
        {t('table.agentColumn')}
      </th>
    </tr>
  </thead>
  )
}

// The zebra-striped, paginated agent table. Striping and row hover are owned by
// the `.agents-table` rules in styles.css so hover reliably wins over the
// nth-child stripe. Loading and empty states keep the same frame so the tab does
// not jump as data arrives.
export const AgentsTable = ({
  agents,
  emptyMessage,
  isLoading,
  onDelete,
  onMessage,
  onOpen,
  token,
}: AgentsTableProps) => {
  const prewarm = usePrewarm()

  if (isLoading) {
    return (
      <TableFrame>
        <HeaderRow />
        <tbody>
          <tr>
            <td className="px-4 py-4" colSpan={COLUMN_COUNT}>
              <Skeleton count={SKELETON_ROWS} variant="list" />
            </td>
          </tr>
        </tbody>
      </TableFrame>
    )
  }

  if (agents.length === 0) {
    return (
      <TableFrame>
        <HeaderRow />
        <tbody>
          <tr>
            <td
              className="px-4 py-12 text-center text-sm text-[color:var(--tx3)]"
              colSpan={COLUMN_COUNT}
            >
              {emptyMessage}
            </td>
          </tr>
        </tbody>
      </TableFrame>
    )
  }

  return (
    <TableFrame>
      <HeaderRow />
      <tbody>
        {agents.map((agent) => (
          <AgentListRow
            agent={agent}
            key={agent.id}
            {...(onDelete ? { onDelete } : {})}
            onMessage={onMessage}
            onOpen={onOpen}
            prewarm={prewarm}
            token={token}
          />
        ))}
      </tbody>
    </TableFrame>
  )
}

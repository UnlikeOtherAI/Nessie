import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { Skeleton } from '../../primitives/Skeleton'
import { ExpandableTable } from '../../shared/ExpandableTable'
import { TriggerListRow } from './TriggerListRow'
import type { TriggerRegistryMaps } from './trigger-presentation'

type TriggersTableProps = {
  emptyMessage: string
  isLoading: boolean
  onOpen: (triggerId: string) => void
  registry: TriggerRegistryMaps
  triggers: AgentTriggerRecord[]
}

const SKELETON_ROWS = 4
const COLUMN_COUNT = 6

const TableFrame = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation('triggers')
  return <ExpandableTable
    className="overflow-hidden rounded-xl border border-[color:var(--sep)]"
    expandable={false}
    label={t('table.ariaLabel')}
  >
    {/* A list, not a data grid: each cell carries its own width and the name
        takes the rest, so `data-layout="fixed"` lifts the shared viewport's
        10rem floor that pushed a row's actions off a phone's edge. */}
    <table className="admin-table w-full border-collapse" data-layout="fixed">{children}</table>
  </ExpandableTable>
}

const headerClass = [
  'px-3 py-2 text-left text-[11px] font-semibold uppercase',
  'tracking-[0.12em] text-[color:var(--tx3)]',
].join(' ')

const HeaderRow = () => {
  const { t } = useTranslation('triggers')
  return <thead>
    <tr className="border-b border-[color:var(--sep)]">
      <th className={`${headerClass} pl-4`} colSpan={2} scope="col">{t('table.trigger')}</th>
      <th className={headerClass} scope="col">{t('table.status')}</th>
      <th className={`${headerClass} hidden md:table-cell`} scope="col">{t('table.type')}</th>
      <th className={`${headerClass} hidden lg:table-cell`} scope="col">{t('table.nextRun')}</th>
      <th className={headerClass} scope="col"><span className="sr-only">{t('table.open')}</span></th>
    </tr>
  </thead>
}

// The zebra-striped, paginated trigger table — the same frame the agents and
// executors lists use, through the shared `.admin-table` rules in styles.css.
// Loading and empty states keep that frame so the page does not jump as data
// arrives or as a filter narrows it.
export const TriggersTable = ({
  emptyMessage,
  isLoading,
  onOpen,
  registry,
  triggers,
}: TriggersTableProps) => {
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

  if (triggers.length === 0) {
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
        {triggers.map((trigger) => (
          <TriggerListRow
            key={trigger.id}
            onOpen={onOpen}
            registry={registry}
            trigger={trigger}
          />
        ))}
      </tbody>
    </TableFrame>
  )
}

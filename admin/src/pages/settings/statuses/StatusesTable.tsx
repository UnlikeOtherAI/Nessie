import { faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import type { UserStatusRecord } from '../../../lib/api-client'
import { Pill } from '../../../components/primitives/Pill'
import { Skeleton } from '../../../components/primitives/Skeleton'
import { ExpandableTable } from '../../../components/shared/ExpandableTable'
import { describeStatusPlansBriefly } from './status-presentation'

type StatusesTableProps = {
  emptyMessage: string
  isLoading: boolean
  onActivate: (statusId: string) => void
  onClear: () => void
  onOpen: (statusId: string) => void
  statuses: UserStatusRecord[]
}

const SKELETON_ROWS = 4
const COLUMN_COUNT = 5

const TableFrame = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation('settings')
  return (
  <ExpandableTable
    className="overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)]"
    expandable={false}
    label={t('statuses.tableLabel')}
  >
    {/* `data-layout="fixed"` lifts the shared viewport's 10rem floor on every
        cell (styles.css), which held the 36px icon column at 160px and left
        the icon stranded far from its label. */}
    <table className="w-full border-collapse" data-layout="fixed">{children}</table>
  </ExpandableTable>
  )
}

const headerClass = [
  'px-3 py-2 text-left text-[11px] font-semibold uppercase',
  'tracking-[0.12em] text-[color:var(--tx3)]',
].join(' ')

const HeaderRow = () => {
  const { t } = useTranslation('settings')
  return (
  <thead className="sr-only">
    <tr className="border-b border-[color:var(--sep)]">
      <th className={`${headerClass} pl-4`} colSpan={2} scope="col">{t('statuses.status')}</th>
      <th className={`${headerClass} hidden md:table-cell`} scope="col">{t('statuses.schedules')}</th>
      <th className={headerClass} colSpan={2} scope="col"><span className="sr-only">{t('statuses.open')}</span></th>
    </tr>
  </thead>
  )
}

// The status list uses the shared table viewport without dense-table striping.
// The response agent and contact rules a status can store are not
// shown: nothing acts on them yet (plan §9, §12.7), so a column counting them
// would promise behaviour that does not happen. Their data is kept.
export const StatusesTable = ({
  emptyMessage,
  isLoading,
  onActivate,
  onClear,
  onOpen,
  statuses,
}: StatusesTableProps) => {
  const { t } = useTranslation('settings')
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

  if (statuses.length === 0) {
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
        {statuses.map((status) => (
          <tr
            className={`cursor-pointer border-b border-[color:var(--sep)] last:border-b-0 hover:bg-[color:var(--overlay-weak)] focus-visible:outline-2 focus-visible:outline-[color:var(--accent)] ${status.activeNow ? 'bg-[color:var(--success-soft)]' : 'bg-[color:var(--panel)]'}`}
            key={status.id}
            onClick={() => onOpen(status.id)}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen(status.id)
              }
            }}
          >
            <td className="w-14 py-3 pl-4 pr-0 text-center align-middle">
              <span className="inline-grid h-11 w-11 place-items-center rounded-xl bg-[color:var(--overlay-weak)] text-2xl" aria-hidden>{status.emoji || '◦'}</span>
            </td>
            <td className="min-w-0 px-3 py-2.5 align-middle">
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate text-base font-semibold text-[color:var(--tx)]">
                  {status.label}
                </span>
                {status.activeNow ? (
                  <Pill height="control" tone="success" uppercase={false}>{t('statuses.active')}</Pill>
                ) : null}
              </div>
            </td>
            <td className="hidden px-3 py-3 align-middle text-sm text-[color:var(--tx2)] md:table-cell">
              {status.isActive
                ? t('statuses.activeManual')
                : describeStatusPlansBriefly(status.schedules) ?? t('statuses.manualOnly')}
            </td>
            <td className="py-3 pl-0 pr-3 text-right align-middle" onClick={(event) => event.stopPropagation()}>
              <button className={`admin-button ${status.isActive ? 'admin-button-secondary' : 'admin-button-primary'} min-w-24`} onClick={() => status.isActive ? onClear() : onActivate(status.id)} type="button">{status.isActive ? t('statuses.cancel') : t('statuses.activate')}</button>
            </td>
            <td className="w-8 py-3 pl-0 pr-4 text-right align-middle">
              <FontAwesomeIcon className="h-3 w-3 text-[color:var(--tx3)]" icon={faChevronRight} />
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  )
}

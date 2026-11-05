import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'

/**
 * The people a send went to, one row each — a newsletter's recipients, an
 * outreach batch's — shared so both read the same: who it was addressed to,
 * what became of it with the reason under it, then the send's own columns.
 * Below 48rem the outcome folds under the person, as every list here does. A
 * row opens where the rest of that person's story is, when it has somewhere.
 */

/** What became of one person's message: the word on the chip and, when there is one, why. */
export type RecipientOutcome = { detail: string; label: string; tone: PillTone }

const OutcomePill = ({ outcome }: { outcome: RecipientOutcome }) => (
  <Pill height="control" radius="chip" tone={outcome.tone}>{outcome.label}</Pill>
)

export const RecipientsTable = <Row,>({
  canOpen, columns = [], headers, label, loading = false, onOpen, openLabel, outcome, person, rowKey, rows,
}: {
  /** A row with nowhere to open shows no chevron. */
  canOpen?: (row: Row) => boolean
  /** The send's own columns, after who and what became of it. */
  columns?: DataTableColumn<Row>[]
  headers: { outcome: string; person: string }
  label: string
  loading?: boolean
  onOpen: (row: Row) => void
  openLabel: (row: Row) => string
  outcome: (row: Row) => RecipientOutcome
  /** The name the send addressed them by, and the address it went to. */
  person: (row: Row) => { address: string; name: string }
  rowKey: (row: Row) => string
  rows: Row[]
}) => (
  <DataTable
    {...(canOpen ? { canOpenRow: canOpen } : {})}
    columns={[
      {
        header: headers.person,
        key: 'person',
        render: (row) => {
          const who = person(row)
          const result = outcome(row)
          return (
            <div className="min-w-0">
              <div className="truncate font-medium">{who.name || who.address}</div>
              {who.name ? <div className="truncate text-xs text-[color:var(--tx2)]">{who.address}</div> : null}
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
                <OutcomePill outcome={result} />
                {result.detail ? <span>{result.detail}</span> : null}
              </div>
            </div>
          )
        },
      },
      {
        header: headers.outcome,
        hideWhenNarrow: true,
        key: 'outcome',
        render: (row) => {
          const result = outcome(row)
          return (
            <div className="flex flex-col items-start gap-1">
              <OutcomePill outcome={result} />
              {result.detail ? <span className="text-xs text-[color:var(--tx3)]">{result.detail}</span> : null}
            </div>
          )
        },
      },
      ...columns,
    ]}
    expandable={false}
    label={label}
    loading={loading}
    onRowClick={onOpen}
    rowActionLabel={openLabel}
    rowKey={rowKey}
    rows={rows}
  />
)

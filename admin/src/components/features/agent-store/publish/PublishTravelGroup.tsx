import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'

export type TravelRow = {
  detail: string | null
  id: string
  /** Why this row cannot be ticked; null when it can. */
  refusal: string | null
  title: string
}

/** A tick's box is 16 px; what a finger presses is 44. Both groups' ticks line up in one column. */
const TICK_TARGET = [
  'inline-flex shrink-0 items-center justify-center',
  'pointer-coarse:min-h-11 pointer-coarse:min-w-11',
].join(' ')

type PublishTravelGroupProps = {
  /** A line under the heading: what the group's default means. */
  help?: string
  label: string
  onToggle: (id: string, on: boolean) => void
  onToggleAll: (on: boolean) => void
  rows: readonly TravelRow[]
  selected: ReadonlySet<string>
  testId: string
}

/**
 * One kind of thing that can travel: a tick for the whole group, its count,
 * and a fold listing every item with a tick of its own. A row that cannot
 * travel stays in the list, unticked and disabled, with the reason — leaving
 * it out would have a person wondering where their document went.
 */
export const PublishTravelGroup = ({
  help,
  label,
  onToggle,
  onToggleAll,
  rows,
  selected,
  testId,
}: PublishTravelGroupProps) => {
  const { t } = useTranslation('agentStore')
  const id = useId()
  const [open, setOpen] = useState(false)
  const selectable = rows.filter((row) => row.refusal === null)
  const chosen = selectable.filter((row) => selected.has(row.id)).length
  const all = selectable.length > 0 && chosen === selectable.length

  return (
    <section className="border-t border-[color:var(--sep)] py-3 first:border-t-0" data-testid={testId}>
      <div className="flex items-center gap-3">
        {/* The label is the target: a finger gets 44 px around a 16 px box. */}
        <label className={TICK_TARGET}>
          <input
            aria-label={label}
            checked={all}
            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
            data-testid={`${testId}-all`}
            disabled={selectable.length === 0}
            onChange={(event) => onToggleAll(event.target.checked)}
            ref={(node) => {
              // Some but not all: the one state a checkbox cannot be given as an attribute.
              if (node) node.indeterminate = chosen > 0 && !all
            }}
            type="checkbox"
          />
        </label>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-[color:var(--tx)]">
            {label}
            <span className="font-normal text-[color:var(--tx3)]" data-testid={`${testId}-count`}>
              {' · '}{rows.length === 0 ? t('publish.nothingHere') : t('publish.selectedOf', {
                selected: chosen, total: rows.length,
              })}
            </span>
          </p>
          {help ? <p className="text-xs leading-5 text-[color:var(--tx3)]">{help}</p> : null}
        </div>
        {rows.length > 0 ? (
          <button
            aria-controls={id}
            aria-expanded={open}
            className="admin-button admin-button-compact admin-button-secondary"
            data-testid={`${testId}-fold`}
            onClick={() => setOpen((current) => !current)}
            type="button"
          >
            <span className="inline-flex items-center gap-1">
              <Icon name={open ? 'chevronDown' : 'chevronRight'} size="xs" />
              {open ? t('publish.hideItems') : t('publish.showItems')}
            </span>
          </button>
        ) : null}
      </div>
      {open ? (
        <ul className="mt-2 grid gap-1 pl-7 pointer-coarse:pl-14" id={id}>
          {rows.map((row) => (
            <li data-testid={`${testId}-row-${row.id}`} key={row.id}>
              {/* One label around the box and its words, so the whole row is the target. */}
              <label className="flex min-w-0 items-start gap-2 text-sm pointer-coarse:min-h-11 pointer-coarse:py-2">
                <input
                  checked={row.refusal === null && selected.has(row.id)}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                  disabled={row.refusal !== null}
                  onChange={(event) => onToggle(row.id, event.target.checked)}
                  type="checkbox"
                />
                <span className="min-w-0 flex-1">
                  <span className={row.refusal ? 'text-[color:var(--tx3)]' : 'text-[color:var(--tx)]'}>
                    {row.title}
                  </span>
                  {row.refusal ?? row.detail ? (
                    <span className="block text-xs text-[color:var(--tx3)]">{row.refusal ?? row.detail}</span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

/** A group with nothing to choose in it: Instructions, which always travel. */
export const PublishFixedGroup = ({ label, note }: { label: string; note: string }) => (
  <section
    className="border-t border-[color:var(--sep)] py-3 first:border-t-0"
    data-testid="publish-group-instructions"
  >
    <div className="flex items-center gap-3">
      <span className={TICK_TARGET}>
        <input
          aria-label={label}
          checked
          className="h-4 w-4 shrink-0 accent-[var(--accent)]"
          disabled
          readOnly
          type="checkbox"
        />
      </span>
      <p className="text-sm font-medium text-[color:var(--tx)]">
        {label}
        <span className="font-normal text-[color:var(--tx3)]"> · {note}</span>
      </p>
    </div>
  </section>
)

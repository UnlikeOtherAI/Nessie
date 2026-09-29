import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import type { TaskTypeSummary } from '@nessie/schemas'

import { Popover } from '../../../overlays/Popover'
import { Icon, type IconName } from '../../../primitives/icons'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'

export type TaskTypeMenuOption = {
  disabled?: boolean
  /** A row that is not a type ("All types", "No type") draws this glyph. */
  glyph?: IconName
  label: string
  title?: string
  /** A type's row draws its mark. */
  type?: TaskTypeSummary
  value: string
}

type TaskTypeMenuProps = {
  /** The control's name: "Type", "Filter by type". */
  ariaLabel: string
  /** Header use: one square mark, the name moved to the accessible description. */
  compact?: boolean
  disabled?: boolean
  id?: string
  /** The last row: the board's Types tab (*Manage types…*). */
  manage?: { href: string; label: string; onFollow?: () => void } | null
  onChange: (value: string) => void
  options: readonly TaskTypeMenuOption[]
  triggerClassName?: string
  value: string
}

const optionClass = (selected: boolean): string => [
  'flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors',
  'hover:bg-[color:var(--main-hover)] focus-visible:bg-[color:var(--overlay)] focus-visible:outline-none',
  'disabled:cursor-not-allowed disabled:opacity-50',
  selected ? 'text-[color:var(--tx)] font-medium' : 'text-[color:var(--tx2)]',
].join(' ')

const OptionMark = ({ option }: { option: TaskTypeMenuOption }) =>
  option.type
    ? <TaskTypeMark type={option.type} />
    : (
      <span aria-hidden="true" className="flex h-5 w-5 flex-none items-center justify-center text-[color:var(--tx3)]">
        <Icon name={option.glyph ?? 'minus'} size="sm" />
      </span>
    )

/**
 * A short list of a board's ticket types, each drawn with its mark — the one
 * control the ticket dialog's Type field and the board's type filter share,
 * given different rows. A native `<select>` cannot draw a mark in its
 * options, and the mark is how a type is told apart, so this is a listbox in
 * the shared popover: arrow keys, Home and End move, Enter or Space picks,
 * Escape closes back to the trigger.
 */
export const TaskTypeMenu = ({
  ariaLabel,
  compact = false,
  disabled = false,
  id,
  manage,
  onChange,
  options,
  triggerClassName,
  value,
}: TaskTypeMenuProps) => {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef(new Map<string, HTMLButtonElement>())
  const listboxId = useId()
  const selectedTextId = `${listboxId}-selected`
  const selected = options.find((option) => option.value === value) ?? options[0]

  useEffect(() => {
    if (!open) return undefined
    const frame = window.requestAnimationFrame(() => {
      const target = optionRefs.current.get(value) ?? optionRefs.current.values().next().value
      target?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, value])

  const close = (restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  const choose = (next: string) => {
    onChange(next)
    close(true)
  }

  const enabled = options.filter((option) => !option.disabled)
  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close(true)
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const current = event.target instanceof HTMLElement ? event.target.dataset.typeOption : undefined
    const index = enabled.findIndex((option) => option.value === current)
    const next = event.key === 'Home'
      ? enabled[0]
      : event.key === 'End'
        ? enabled[enabled.length - 1]
        : enabled[Math.min(Math.max(index + (event.key === 'ArrowDown' ? 1 : -1), 0), enabled.length - 1)]
    if (next) optionRefs.current.get(next.value)?.focus()
  }

  return (
    <>
      <button
        aria-controls={open ? listboxId : undefined}
        aria-describedby={selectedTextId}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        className={[
          'admin-input flex items-center text-left disabled:cursor-not-allowed disabled:opacity-60',
          compact ? 'w-[var(--page-header-action-height)] justify-center p-0' : 'w-full gap-2',
          triggerClassName ?? '',
        ].join(' ')}
        data-task-type-menu
        disabled={disabled}
        id={id}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
          }
        }}
        ref={triggerRef}
        type="button"
      >
        {selected ? <OptionMark option={selected} /> : null}
        <span className={compact ? 'sr-only' : 'min-w-0 flex-1 truncate'} id={selectedTextId}>
          {selected?.label}
        </span>
        {compact ? null : <Icon className="text-[color:var(--tx3)]" name="chevronDown" size="xs" />}
      </button>
      <Popover
        anchorRef={triggerRef}
        className="flex w-[min(18rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={ariaLabel}
        onClose={() => setOpen(false)}
        onKeyDown={onListKeyDown}
        open={open}
        placement="bottom-start"
        role="dialog"
      >
        <div aria-label={ariaLabel} className="min-h-0 overflow-y-auto py-1" id={listboxId} role="listbox">
          {options.map((option) => (
            <button
              aria-selected={option.value === value}
              className={optionClass(option.value === value)}
              data-type-option={option.value}
              disabled={option.disabled}
              key={option.value}
              onClick={() => choose(option.value)}
              ref={(node) => {
                if (node) optionRefs.current.set(option.value, node)
                else optionRefs.current.delete(option.value)
              }}
              role="option"
              title={option.title}
              type="button"
            >
              <OptionMark option={option} />
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.value === value ? <Icon className="text-[color:var(--accent)]" name="check" size="sm" /> : null}
            </button>
          ))}
        </div>
        {manage ? (
          <div className="border-t border-[color:var(--sep)] px-3 py-2 text-sm">
            <Link
              className="text-[color:var(--lnk)] hover:underline"
              onClick={() => {
                setOpen(false)
                manage.onFollow?.()
              }}
              to={manage.href}
            >
              {manage.label}
            </Link>
          </div>
        ) : null}
      </Popover>
    </>
  )
}

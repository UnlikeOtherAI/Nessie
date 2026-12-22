import { Skeleton } from '../../../primitives/Skeleton'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ticketSearchNeedsText, useTicketSearch, type TicketSearch } from '../../../../facades/tasks/epic-hooks'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { Popover } from '../../../overlays/Popover'
import { Icon } from '../../../primitives/icons'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'
import { isArchivedStatus, statusLabel } from './kanban-config'

type TicketSearchPickerProps = {
  /** The trigger's accessible name and the list's: "Epic", "Add existing tickets". */
  label: string
  /** What the trigger draws. */
  children: ReactNode
  triggerClassName?: string
  disabled?: boolean
  /** Keep portalled source labels and search outside page-assistant observation. */
  privateContent?: boolean
  /** The one search behind the list; null while there is no board to search. */
  search: TicketSearch | null
  /** A last row that picks no ticket at all ("None"). */
  noneLabel?: string
  /** Tickets the list leaves out: the ticket being edited, the tickets already chosen. */
  exclude?: readonly string[]
  emptyLabel: string
  /** The trigger's id, for the field label that names it. */
  id?: string
  onPick: (ticket: TaskRecord | null) => void
}

/** Open tickets first: a ticket someone is still working is the likelier choice. */
const openFirst = (a: TaskRecord, b: TaskRecord): number =>
  Number(a.status === 'done' || isArchivedStatus(a.status)) - Number(b.status === 'done' || isArchivedStatus(b.status))

/** A failed or cancelled epic takes no new tickets (PARENT_CLOSED), so it is shown but not offered. */
export const takesTickets = (ticket: TaskRecord, isEpic: boolean): boolean =>
  !isEpic || !(ticket.archivedAt || ticket.status === 'failed' || ticket.status === 'cancelled')

/**
 * Pick one ticket of a board, found through the human ticket search
 * (`GET /api/v1/tasks/search`) — the Epic field's epics, *Add existing…*'s
 * tickets in no epic. Text narrows it on the server; with none, a board or epic
 * filter alone lists, and a search without one asks for text first. A listbox in
 * the shared popover: arrow keys move, Enter picks, Escape closes back to the
 * trigger.
 */
export const TicketSearchPicker = ({
  children,
  disabled = false,
  emptyLabel,
  exclude = [],
  id,
  label,
  noneLabel,
  onPick,
  privateContent = false,
  search,
  triggerClassName,
}: TicketSearchPickerProps) => {
  const { t } = useTranslation('projects')
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [settled, setSettled] = useState('')
  const [highlight, setHighlight] = useState(0)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listboxId = useId()
  const query = useTicketSearch(search, settled, open)

  // The search asks the server; a keystroke waits a moment for the next one.
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), 250)
    return () => window.clearTimeout(timer)
  }, [text])

  useEffect(() => {
    if (!open) return undefined
    setText('')
    setSettled('')
    setHighlight(0)
    const focus = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(focus)
  }, [open])

  const needsText = Boolean(search && ticketSearchNeedsText(search, settled))
  const excluded = new Set(exclude)
  // A disabled search keeps its last answer; it must not be offered under an emptied box.
  const tickets = (needsText ? [] : query.data ?? []).filter((ticket) => !excluded.has(ticket.id)).sort(openFirst)
  const rows: (TaskRecord | null)[] = [...tickets, ...(noneLabel ? [null] : [])]

  const pick = (ticket: TaskRecord | null) => {
    onPick(ticket)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight((index) => Math.min(Math.max(index + (event.key === 'ArrowDown' ? 1 : -1), 0), rows.length - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[highlight]
      if (row === null) pick(null)
      else if (row && takesTickets(row, Boolean(search?.isEpic))) pick(row)
    }
  }

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        className={triggerClassName ?? 'admin-input flex w-full min-w-0 max-w-full items-center gap-2 text-left disabled:opacity-60'}
        disabled={disabled}
        id={id}
        onClick={() => setOpen((current) => !current)}
        ref={triggerRef}
        type="button"
      >
        {children}
      </button>
      <Popover
        anchorRef={triggerRef}
        className="flex w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={label}
        onClose={() => setOpen(false)}
        onKeyDown={onKeyDown}
        open={open}
        placement="bottom-start"
        role="dialog"
      >
        <div data-nessie-private={privateContent || undefined}>
        <div className="border-b border-[color:var(--sep)] p-2">
          <input
            aria-controls={listboxId}
            aria-label={t('ticketPicker.search')}
            className="admin-input w-full"
            onChange={(event) => {
              setText(event.target.value)
              setHighlight(0)
            }}
            placeholder={t('ticketPicker.search')}
            ref={inputRef}
            value={text}
          />
        </div>
        <div aria-label={label} className="max-h-72 min-h-0 overflow-y-auto py-1" id={listboxId} role="listbox">
          {needsText ? (
            <p className="px-3 py-2 text-sm text-[color:var(--tx3)]">{t('ticketPicker.typeToSearch')}</p>
          ) : query.isLoading ? (
            <Skeleton className="px-3 py-2" label={t('ticketPicker.loading')} variant="list" />
          ) : query.isError ? (
            <p className="px-3 py-2 text-sm text-[color:var(--danger-text)]">{t('ticketPicker.error')}</p>
          ) : tickets.length === 0 ? (
            <p className="px-3 py-2 text-sm text-[color:var(--tx3)]">{emptyLabel}</p>
          ) : null}
          {rows.map((row, index) => {
            const offered = row === null || takesTickets(row, Boolean(search?.isEpic))
            return (
              <button
                aria-selected={index === highlight}
                className={[
                  'flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors',
                  'hover:bg-[color:var(--main-hover)] disabled:cursor-not-allowed disabled:opacity-50',
                  index === highlight ? 'bg-[color:var(--overlay)] text-[color:var(--tx)]' : 'text-[color:var(--tx2)]',
                ].join(' ')}
                data-ticket-option={row?.id ?? 'none'}
                disabled={!offered}
                key={row?.id ?? 'none'}
                onClick={() => pick(row)}
                onMouseEnter={() => setHighlight(index)}
                role="option"
                title={offered ? undefined : t('ticketPicker.closedEpic')}
                type="button"
              >
                {row === null ? (
                  <span aria-hidden className="flex h-5 w-5 flex-none items-center justify-center text-[color:var(--tx3)]">
                    <Icon name="minus" size="sm" />
                  </span>
                ) : row.type ? <TaskTypeMark type={row.type} /> : <span aria-hidden className="h-5 w-5 flex-none" />}
                <span className="min-w-0 flex-1 truncate">
                  {row === null ? noneLabel : row.title ?? row.purpose ?? t('task.untitled')}
                </span>
                {row ? <span className="shrink-0 text-xs text-[color:var(--tx3)]">{statusLabel(row.status, t)}</span> : null}
              </button>
            )
          })}
        </div>
        </div>
      </Popover>
    </>
  )
}

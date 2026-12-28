import { Skeleton } from '../../../primitives/Skeleton'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TaskSearchRecord } from '@nessie/schemas'

import { ticketSearchNeedsText, useTicketSearch, type TicketSearch } from '../../../../facades/tasks/epic-hooks'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { claimError } from '../../../../lib/claimed-errors'
import { Popover } from '../../../overlays/Popover'
import { Button } from '../../../primitives/Button'
import { Icon } from '../../../primitives/icons'
import { TaskTypeMarkOrPlain } from '../../../shared/TaskTypeMark'
import { taskTypeName } from '../../../shared/task-type-presentation'
import { isArchivedStatus } from './kanban-config'
import { ticketColumnLabel } from './ticket-column-label'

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
  /** Why a ticket that was found cannot be picked, said in its row; null for one that can. */
  unavailable?: (ticket: TaskRecord) => string | null
  /** The trigger's id, for the field label that names it. */
  id?: string
  /** A write keeps the search open until it succeeds. Local selections close immediately. */
  onPick: (ticket: TaskRecord | null) => void | Promise<void>
  pickErrorMessage?: (cause: unknown) => string
}

/** Open tickets first: a ticket someone is still working is the likelier choice. */
const openFirst = (a: TaskRecord, b: TaskRecord): number =>
  Number(a.status === 'done' || isArchivedStatus(a.status)) - Number(b.status === 'done' || isArchivedStatus(b.status))

/** A failed or cancelled epic takes no new tickets (PARENT_CLOSED), so it is shown but not offered. */
export const takesTickets = (ticket: Pick<TaskRecord, 'archivedAt' | 'status'>, isEpic: boolean): boolean =>
  !isEpic || !(ticket.archivedAt || isArchivedStatus(ticket.status))

/**
 * Pick one ticket, found through the human ticket search
 * (`GET /api/v1/tasks/search`) — the Epic field's epics, *Add existing…*'s
 * tickets in no epic, the tickets another may depend on. A title, a number or a
 * key narrows it on the server; with none, a board or epic filter alone lists,
 * and a search without one asks for text first. A listbox in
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
  pickErrorMessage,
  privateContent = false,
  search,
  triggerClassName,
  unavailable,
}: TicketSearchPickerProps) => {
  const { t } = useTranslation('projects')
  const { t: commonT } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const [pickError, setPickError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [settled, setSettled] = useState('')
  const [highlight, setHighlight] = useState(0)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const pendingPick = useRef<Promise<void> | null>(null)
  const listboxId = useId()
  const typing = text !== settled
  const query = useTicketSearch(search, settled, open && !typing)

  // The search asks the server; a keystroke waits a moment for the next one.
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), 250)
    return () => window.clearTimeout(timer)
  }, [text])

  useEffect(() => {
    if (!open) return undefined
    setPickError(null)
    setText('')
    setSettled('')
    setHighlight(0)
    const focus = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(focus)
  }, [open])

  const needsText = Boolean(search && ticketSearchNeedsText(search, text))
  const loading = Boolean(search && !needsText && (typing || query.isPending || (query.isError && query.isFetching)))
  const failed = search && !needsText && !loading && query.isError
  const excluded = new Set(exclude)
  // Pointer and keyboard selection share only the answer to the visible search.
  const tickets = search && !needsText && !typing && query.isSuccess
    ? query.data.filter((ticket) => !excluded.has(ticket.id)).sort(openFirst) : []
  // Enter on a pending or empty search must never clear an existing epic.
  const canClear = noneLabel && !text.trim() && !typing && query.isSuccess
  const rows: (TaskSearchRecord | null)[] = [...tickets, ...(canClear ? [null] : [])]
  const refusalOf = (ticket: TaskRecord): string | null =>
    (!takesTickets(ticket, Boolean(search?.isEpic)) ? t('ticketPicker.closedEpic') : unavailable?.(ticket) ?? null)

  const dismiss = () => {
    // The overlay may still be mounted for its closing animation.
    pendingPick.current = null
    setOpen(false)
  }
  const pick = async (ticket: TaskRecord | null) => {
    if (disabled || picking || pendingPick.current) return
    setPickError(null)
    const write = onPick(ticket)
    if (write) {
      pendingPick.current = write
      setPicking(true)
      try {
        await write
        if (pendingPick.current !== write) return
      } catch (cause) {
        if (pendingPick.current === write && inputRef.current) {
          claimError(cause)
          setPickError(pickErrorMessage?.(cause) ?? commonT('forms.actionFailed'))
          inputRef.current.focus()
        }
        return
      } finally {
        pendingPick.current = null
        setPicking(false)
      }
    }
    dismiss()
    triggerRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      dismiss()
      triggerRef.current?.focus()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!rows.length) return
      setHighlight((index) => Math.min(Math.max(index + (event.key === 'ArrowDown' ? 1 : -1), 0), rows.length - 1))
    } else if (event.key === 'Enter' && event.target === inputRef.current) {
      event.preventDefault()
      if (event.nativeEvent.isComposing) return
      const row = rows[highlight]
      if (row === null) void pick(null)
      else if (row && !refusalOf(row)) void pick(row)
    }
  }

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        className={triggerClassName ?? 'admin-input flex w-full min-w-0 max-w-full items-center gap-2 text-left disabled:opacity-60'}
        disabled={!open && (disabled || picking)}
        id={id}
        onClick={() => open ? dismiss() : setOpen(true)}
        ref={triggerRef}
        type="button"
      >
        {children}
      </button>
      <Popover
        anchorRef={triggerRef}
        className="flex w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={label}
        onClose={dismiss}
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
              setPickError(null)
              setText(event.target.value)
              setHighlight(0)
            }}
            placeholder={t('ticketPicker.search')}
            readOnly={picking}
            ref={inputRef}
            value={text}
          />
        </div>
        {pickError ? (
          <p className="px-3 py-2 text-sm text-[color:var(--danger-text)]" role="alert">{pickError}</p>
        ) : null}
        {failed ? (
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <span className="text-sm text-[color:var(--danger-text)]" role="alert">{t('ticketPicker.error')}</span>
            <Button compact onClick={() => {
              inputRef.current?.focus()
              void query.refetch()
            }}>{t('taskLabels.retry')}</Button>
          </div>
        ) : null}
        <div aria-label={label} className="max-h-72 min-h-0 overflow-y-auto py-1" id={listboxId} role="listbox">
          {needsText ? (
            <p className="px-3 py-2 text-sm text-[color:var(--tx3)]">{t('ticketPicker.typeToSearch')}</p>
          ) : loading ? (
            <Skeleton className="px-3 py-2" label={t('ticketPicker.loading')} variant="list" />
          ) : !failed && tickets.length === 0 ? (
            <p className="px-3 py-2 text-sm text-[color:var(--tx3)]">
              {text.trim() ? t('taskDependencies.noMatches') : emptyLabel}
            </p>
          ) : null}
          {rows.map((row, index) => {
            const refusal = row ? refusalOf(row) : null
            const facts = row
              ? [row.key, refusal ?? ticketColumnLabel(row, t), row.type ? taskTypeName(row.type, t) : null]
              : []
            return (
              <button
                aria-selected={index === highlight}
                className={[
                  'flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors',
                  'hover:bg-[color:var(--main-hover)] disabled:cursor-not-allowed disabled:opacity-50',
                  index === highlight ? 'bg-[color:var(--overlay)] text-[color:var(--tx)]' : 'text-[color:var(--tx2)]',
                ].join(' ')}
                data-ticket-option={row?.id ?? 'none'}
                disabled={disabled || picking || refusal !== null}
                key={row?.id ?? 'none'}
                onClick={() => void pick(row)}
                onMouseEnter={() => setHighlight(index)}
                role="option"
                title={refusal ?? undefined}
                type="button"
              >
                {row === null ? (
                  <span aria-hidden className="flex h-5 w-5 flex-none items-center justify-center text-[color:var(--tx3)]">
                    <Icon name="minus" size="sm" />
                  </span>
                ) : <TaskTypeMarkOrPlain type={row.type} />}
                <span className="grid min-w-0 flex-1">
                  <span className="truncate">
                    {row === null ? noneLabel : row.title ?? row.purpose ?? t('task.untitled')}
                  </span>
                  {row ? (
                    <span className="truncate text-xs text-[color:var(--tx3)]" data-ticket-option-facts>
                      {facts.filter(Boolean).join(' · ')}
                    </span>
                  ) : null}
                </span>
              </button>
            )
          })}
        </div>
        </div>
      </Popover>
    </>
  )
}

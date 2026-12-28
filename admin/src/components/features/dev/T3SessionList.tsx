import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { T3ThreadGroup } from '@nessie/schemas'
import { isDesktopApp } from '../../../lib/desktop'
import { knownT3ThreadGroups, t3NeedsYou, t3OpenGroups } from '../../../lib/t3-thread-groups'
import type { T3DisplaySession, T3PartitionedSessions } from '../../../lib/recent-t3-sessions'
import { useT3Folds } from '../../../hooks/useT3Folds'
import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { useContextMenu } from '../../overlays/useContextMenu'
import { ActionMenuButton } from '../../shared/ActionMenuButton'
import { T3SessionRowContent, toUnifiedT3Row, type UnifiedSessionRow } from './T3SessionRow'
import { T3GroupMark } from './t3-organize-items'
import { useT3ThreadOrganize } from './useT3ThreadOrganize'

function ShelfHeader({ label, count, attention, expanded, onToggle, leading }: {
  label: string; count?: number; attention?: number; expanded: boolean; onToggle: () => void; leading?: ReactNode
}) {
  const { t } = useTranslation('dev')
  return <button type="button" aria-expanded={expanded} onClick={onToggle}
    className={`flex min-h-11 w-full items-center gap-2 text-left ${leading
      ? 'text-sm font-semibold text-[color:var(--tx)]' : 'text-xs font-medium text-[color:var(--tx3)]'}`}>
    {leading}<span className="min-w-0 flex-1 truncate" title={leading ? label : undefined}>{label}</span>
    {!expanded && attention ? <Pill size="sm" tone="warning" uppercase={false}>
      {t('t3Organize.needsYou', { count: attention })}</Pill> : null}
    {count !== undefined ? <span className="shrink-0 tabular-nums" aria-label={t('t3Organize.count', { count })}>
      {count}</span> : null}
    <span className={expanded ? 'rotate-180' : ''}><Icon name="chevronDown" size="sm" /></span>
  </button>
}

const rowClass = 'flex min-w-0 flex-1 items-center px-1 py-1 text-left hover:bg-[color:var(--overlay-weak)]'

function RowControl({ row, now }: { row: UnifiedSessionRow; now: number }) {
  const label = row.slim ? [row.title, row.machine, row.group?.name].filter(Boolean).join(' · ') : undefined
  return row.href
    ? <a className={rowClass} href={row.href} target="_blank" rel="noopener noreferrer" aria-label={label}
      data-t3-row onClick={event => { if (isDesktopApp()) { event.preventDefault(); row.onSelect() } }}>
      <T3SessionRowContent row={row} now={now} /></a>
    : <button className={rowClass} type="button" onClick={row.onSelect} aria-label={label} data-t3-row>
      <T3SessionRowContent row={row} now={now} /></button>
}

function OrganizableRow({ row, now, groups }: {
  row: UnifiedSessionRow; now: number; groups: readonly T3ThreadGroup[]
}) {
  const menu = useContextMenu()
  const focus = useRef<HTMLElement | null>(null)
  const element = useRef<HTMLLIElement>(null)
  const nextFocus = useRef<HTMLElement | null>(null)
  const rememberFocus = (target: HTMLElement) => {
    const current = element.current
    focus.current = target.closest<HTMLElement>('[data-t3-row]') ?? current?.querySelector('[data-t3-row]') ?? target
    nextFocus.current = current?.nextElementSibling?.querySelector<HTMLElement>('[data-t3-row]')
      ?? current?.closest('section')?.querySelector<HTMLElement>('button[aria-expanded]')
      ?? current?.previousElementSibling?.querySelector<HTMLElement>('[data-t3-row]') ?? null
  }
  const onMoved = () => {
    const current = element.current
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || current?.contains(document.activeElement)) {
        nextFocus.current?.focus()
      }
    })
  }
  const { items, dialogs, pending, label } = useT3ThreadOrganize(row.organize ?? null, groups, 'list', onMoved)
  return <><li ref={element} data-nessie-private="t3-session"
    className="flex items-center border-b border-[color:var(--sep)] last:border-b-0"
    {...(pending ? {} : menu.triggerPropsFor(rememberFocus))}>
    <RowControl row={{ ...row, organizing: pending }} now={now} />
    <ActionMenuButton controller={menu} onOpen={rememberFocus} returnFocusRef={focus} items={items}
      disabled={pending} label={label} privateContent
      className="admin-button admin-button-ghost min-h-11 min-w-11 shrink-0" />
  </li>{dialogs}</>
}

export const T3ListRow = ({ row, now, groups = [] }: {
  row: UnifiedSessionRow; now: number; groups?: readonly T3ThreadGroup[]
}) => row.organize?.state.canOrganize ? <OrganizableRow row={row} now={now} groups={groups} />
  : <li data-nessie-private={row.privateContent ? "t3-session" : undefined} className="flex border-b border-[color:var(--sep)] last:border-b-0"><RowControl row={row} now={now} /></li>

const PAGE_SIZE = 15
/** `groupKey` marks a T3 group: its fold is remembered, and a closed one still shows who waits for the person. */
function Shelf({ label, rows, children, defaultOpen = false, groupKey, leading, page = false }: {
  label: string; rows: readonly T3DisplaySession[]; children: (row: T3DisplaySession) => ReactNode
  defaultOpen?: boolean; groupKey?: string; leading?: ReactNode; page?: boolean
}) {
  const { t } = useTranslation('dev')
  const folds = useT3Folds('list')
  const [pressed, setPressed] = useState<boolean | null>(null)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const open = groupKey ? folds.isOpen(groupKey, defaultOpen) : pressed ?? defaultOpen
  const waiting = groupKey ? rows.filter(t3NeedsYou) : []
  const shown = open ? page ? rows.slice(0, limit) : rows : waiting
  if (!rows.length) return null
  return <section className="min-w-0" data-nessie-private="t3-sessions">
    <ShelfHeader label={label} leading={leading} attention={waiting.length} expanded={open}
      onToggle={() => groupKey ? folds.setOpen(groupKey, !open, defaultOpen) : setPressed(!open)}
      count={groupKey && open ? undefined : rows.length} />
    {shown.length ? <ul className="min-w-0">{shown.map(children)}</ul> : null}
    {open && page && rows.length > limit ? <button type="button" className="text-xs text-[color:var(--tx3)]"
      onClick={() => setLimit(value => value + PAGE_SIZE)}>
      {t('t3Session.shelves.showMore', { count: Math.min(PAGE_SIZE, rows.length - limit) })}</button> : null}
  </section>
}

export function T3PartitionedSessionList({ partition, now, untitled, onOpenSession, mixedRows }: {
  partition: T3PartitionedSessions; now: number; untitled?: string
  onOpenSession?: (session: T3DisplaySession) => void; mixedRows?: readonly UnifiedSessionRow[]
}) {
  const { t, i18n } = useTranslation('dev')
  const groups = knownT3ThreadGroups(partition.all, i18n.language)
  const open = t3OpenGroups(partition, i18n.language)
  const nothingOpen = !partition.active.length && !partition.working.length
    && !partition.snoozed.length && !mixedRows?.length
  const render = (row: T3DisplaySession, slim = false, inGroup = false) => <T3ListRow key={row.url}
    row={toUnifiedT3Row(row, { slim, inGroup, untitled, onOpen: onOpenSession })} now={now} groups={groups} />
  return <div className="@container grid min-w-0 gap-4" data-t3-partitioned-list="true">
    {mixedRows ? <UnifiedChronologicalSessionList rows={mixedRows} now={now} groups={groups} />
      : open.sections.length ? <>
        {open.sections.map(section => <Shelf key={section.key} label={section.group.name} rows={section.rows}
          defaultOpen leading={<T3GroupMark group={section.group} />} groupKey={section.key}>
          {row => render(row, false, true)}</Shelf>)}
        <Shelf label={t('t3Organize.noGroup')} rows={open.loose} defaultOpen
          groupKey="none" leading={<Icon name="layers" size="sm" />}>
          {row => render(row)}</Shelf>
      </> : <>
        {partition.active.length ? <ul>{partition.active.map(row => render(row))}</ul> : null}
        <Shelf label={t('t3Session.shelves.working')} rows={partition.working} defaultOpen>{row => render(row)}</Shelf>
      </>}
    <Shelf label={t('t3Session.shelves.snoozed')} rows={partition.snoozed}>{row => render(row)}</Shelf>
    <Shelf label={t('sections.settled')} rows={partition.settled} defaultOpen={nothingOpen} page>
      {row => render(row, true)}</Shelf>
    <Shelf label={t('t3Organize.archived')} rows={partition.archived} page>{row => render(row, true)}</Shelf>
  </div>
}

export const UnifiedChronologicalSessionList = ({ rows, now, groups }: {
  rows: readonly UnifiedSessionRow[]; now: number; groups?: readonly T3ThreadGroup[]
}) => <ul className="min-w-0" data-unified-chronological-list="true">
  {rows.map(row => <T3ListRow key={row.id} row={row} now={now} groups={groups} />)}
</ul>

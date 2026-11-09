import type { TFunction } from 'i18next'

import {
  OUTBOX_PATH, OUTBOX_VIEWS, outboxCriteria, outboxPath, type OutboxCriteria, type OutboxView,
} from '../../../components/features/comms/outbox/outbox-model'
import type { IconName } from '../../../components/primitives/icons'
import type { SidebarMenuGroup, SidebarMenuItem, SidebarMenuRow } from '../../../components/shared/sidebar-menu'

const VIEW_ICONS: Record<OutboxView, IconName> = {
  scheduled: 'clock', sent: 'check', skipped: 'x', to_review: 'eye', with_agent: 'bot',
}

/** The lists a person works carry a count; how many were sent or skipped is not news. */
const COUNTED: ReadonlySet<OutboxView> = new Set(['to_review', 'scheduled', 'with_agent'])

/** What the Outbox section shows: each list's size, and the requests messages are waiting from. */
export type ClientsMenuOutbox = {
  counts: Readonly<Record<OutboxView, number>>
  /** Requests with messages waiting for review, each with how many. */
  requests: ReadonlyArray<{ id: string; title: string; waiting: number }>
  t: TFunction<'commsOutbox'>
}

const under = (pathname: string): boolean => pathname === OUTBOX_PATH || pathname.startsWith(`${OUTBOX_PATH}/`)

const current = (row: OutboxCriteria, pathname: string, search: string): boolean => {
  if (!under(pathname)) return false
  const shown = outboxCriteria(search)
  return shown.view === row.view && (shown.request ?? '') === (row.request ?? '')
}

/**
 * Clients › Outbox, above the Inbox: what agents prepared and nobody has
 * sent yet sits over what customers wrote. Only the lists a person works
 * carry a count — To review, Scheduled and With the agent; how many were
 * sent or skipped is not news. The requests appear while more than one has
 * messages waiting, so a reviewer can finish one before starting the next.
 */
export const outboxMenuGroup = (
  { counts, requests, t }: ClientsMenuOutbox, pathname: string, search: string,
): SidebarMenuGroup => {
  const row = (
    id: string, label: string, icon: IconName, criteria: OutboxCriteria, count?: number,
  ): SidebarMenuRow => ({
    count: count && count > 0 ? { label: t('menu.count', { count }), text: String(count) } : undefined,
    id,
    kind: 'row',
    label,
    leading: { icon },
    selection: current(criteria, pathname, search) ? 'current' : undefined,
    to: outboxPath(criteria),
  })
  const waitingRequests = requests.filter((request) => request.waiting > 0)
  const items: SidebarMenuItem[] = [
    ...OUTBOX_VIEWS.map((view) => row(`outbox:${view}`, t(`views.${view}`), VIEW_ICONS[view], { view },
      COUNTED.has(view) ? counts[view] : undefined)),
    ...(waitingRequests.length > 1 ? [
      { id: 'outbox:requests', kind: 'heading' as const, label: t('menu.requests') },
      ...waitingRequests.map((request) => row(`outbox:request:${request.id}`, request.title, 'list',
        { request: request.id, view: 'to_review' }, request.waiting)),
    ] : []),
  ]
  return { header: { label: t('title') }, id: 'outbox', items: { items, status: 'ready' } }
}

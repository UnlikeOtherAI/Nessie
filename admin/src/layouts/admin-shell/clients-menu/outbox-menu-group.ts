import type { TFunction } from 'i18next'
import { OUTBOX_UNSENT_VIEWS, type CommsLifecycleStage } from '@nessie/schemas'
import { lifecycleMenu, OUTBOX_LIFECYCLE_EXPANSION_ID, type ClientsMenuStageState } from './lifecycle-menu'

import {
  OUTBOX_PATH, OUTBOX_VIEWS, outboxCriteria, outboxPath, outboxUnsentCount, type OutboxCriteria, type OutboxView,
} from '../../../facades/comms/outbox-model'
import type { IconName } from '../../../components/primitives/icons'
import type { SidebarMenuGroup, SidebarMenuItem, SidebarMenuRow } from '../../../components/shared/sidebar-menu'

const VIEW_ICONS: Record<OutboxView, IconName> = {
  scheduled: 'clock', sent: 'check', skipped: 'x', to_review: 'eye', with_agent: 'bot',
}

/** The lists a person works carry a count; how many were sent or skipped is not news. */
const COUNTED: ReadonlySet<OutboxView> = new Set(OUTBOX_UNSENT_VIEWS)

/** Status counts and the visible stages in the team's configured order. */
export type ClientsMenuOutbox = {
  counts: Readonly<Record<OutboxView, number>>
  stages?: ReadonlyArray<CommsLifecycleStage & { count: number }>
  stageState?: ClientsMenuStageState | undefined
  lifecycleLabel?: string
  t: TFunction<'commsOutbox'>
}

const under = (pathname: string): boolean => pathname === OUTBOX_PATH || pathname.startsWith(`${OUTBOX_PATH}/`)

const current = (row: OutboxCriteria, pathname: string, search: string): boolean => {
  if (!under(pathname)) return false
  const shown = outboxCriteria(search)
  if (shown.unsent || row.unsent) return shown.unsent === row.unsent
  return shown.view === row.view && shown.lifecycle === row.lifecycle && (shown.request ?? '') === (row.request ?? '')
}

/** Request-specific links still open their original queue from the request card. */
export const outboxMenuGroup = (
  { counts, stages = [], lifecycleLabel, stageState, t }: ClientsMenuOutbox, pathname: string, search: string,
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
    to: outboxPath({ ...criteria, mine: pathname.startsWith(OUTBOX_PATH) && outboxCriteria(search).mine === true }),
  })
  const items: SidebarMenuItem[] = [
    ...OUTBOX_VIEWS.map((view) => row(`outbox:${view}`, t(`views.${view}`), VIEW_ICONS[view], { view },
      COUNTED.has(view) ? counts[view] : undefined)),
  ]
  const unsent = outboxUnsentCount(counts)
  if (lifecycleLabel) {
    const unsentRows = unsent > 0 ? [row('outbox:unsent', t('sales.unsent'), 'clock',
      { unsent: true, allStatuses: true, view: 'to_review' }, unsent)] : []
    items.push(...lifecycleMenu(OUTBOX_LIFECYCLE_EXPANSION_ID, lifecycleLabel, stages, stageState,
      (stage, count) => ({
        ...row('outbox:stage:' + stage.key, stage.label, 'list',
          { lifecycle: stage.key, allStatuses: true, view: 'to_review' }, count),
        selection: under(pathname) && outboxCriteria(search).lifecycle === stage.key ? 'current' : undefined,
      }), unsentRows))
  }
  return { header: { label: t('title') }, id: 'outbox', items: { items, status: 'ready' } }
}

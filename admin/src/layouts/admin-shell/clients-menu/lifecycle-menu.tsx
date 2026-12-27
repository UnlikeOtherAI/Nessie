import type { CommsLifecycleStage } from '@nessie/schemas'
import { createElement } from 'react'
import { LifecycleStageMark } from '../../../components/shared/LifecycleStageMark'
import type { SidebarMenuChildren, SidebarMenuItem, SidebarMenuRow } from '../../../components/shared/sidebar-menu'

export const INBOX_LIFECYCLE_EXPANSION_ID = 'inbox-lifecycle'
export const OUTBOX_LIFECYCLE_EXPANSION_ID = 'outbox-lifecycle'

export type ClientsMenuStageState =
  (Exclude<SidebarMenuChildren, { status: 'ready' }> & { retainRows?: boolean })
  | { status: 'denied'; message: string }
  | { status: 'empty'; message: string }

export const stageChildren = (id: string, items: SidebarMenuItem[],
  state?: ClientsMenuStageState): SidebarMenuChildren => {
  if (state?.status === 'empty' || state?.status === 'denied') {
    return { status: 'ready', items: [{
      id: `${id}:${state.status}`, kind: 'note', text: state.message,
      tone: state.status === 'denied' ? 'error' : 'quiet',
    }] }
  }
  if (state?.status === 'error' && state.retainRows) {
    return { status: 'ready', items: [...items, {
      id: `${id}:refresh-error`, kind: 'note', tone: 'error', text: state.message,
      action: { label: state.retryLabel, onPress: state.onRetry },
    }] }
  }
  return state ?? { status: 'ready', items }
}

type CountedStage = CommsLifecycleStage & { count?: number | undefined }

/** Both sales queues use the same marks, positive counts, and disclosure behaviour. */
export const lifecycleMenu = (
  id: string, label: string, stages: readonly CountedStage[], state: ClientsMenuStageState | undefined,
  row: (stage: CountedStage, count: number) => SidebarMenuRow,
  firstRows: SidebarMenuRow[] = [],
): SidebarMenuItem[] => {
  const items = [...firstRows, ...stages.flatMap(stage => stage.count && stage.count > 0
    ? [{ ...row(stage, stage.count), leading: createElement(LifecycleStageMark, { stage }) }] : [])]
  if (!items.length && !state) return []
  return [{ id, kind: 'fold', label: label.toLocaleUpperCase(), indentChildren: true, startsOpen: true,
    children: stageChildren(id, items, state) }]
}

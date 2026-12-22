import type { TFunction } from 'i18next'
import type { DevSessionOrganize, T3ThreadGroup, T3ThreadOrganize } from '@nessie/schemas'
import type { T3OrganizeTarget } from '../../../facades/executors/t3-organize'
import { t3SnoozeChoices } from '../../../lib/local-datetime'
import type { ContextMenuItem } from '../../overlays/ContextMenu'
import type { IconName } from '../../primitives/icons'
import type { SidebarMenuAction } from '../../shared/sidebar-menu'
import { PROJECT_BADGE_STYLES } from './T3ProviderIcons'

export type T3OrganizeSubject = {
  target: T3OrganizeTarget; title: string; computer: string; working: boolean
  state: Partial<DevSessionOrganize>
}

export function T3GroupMark({ group }: { group: Omit<T3ThreadGroup, 'id'> }) {
  return group.icon?.kind === 'emoji' ? <span aria-hidden="true">{group.icon.emoji}</span>
    : <span aria-hidden="true" className="inline-block size-2 shrink-0 rounded-full"
      style={{ backgroundColor: PROJECT_BADGE_STYLES[group.color ?? 'gray'].fg }} />
}

/** What a reader may do with one session. `show` opens the two choices that need a dialog. */
export function t3OrganizeItems({ groups, language, now, scope, show, submit, subject, t }: {
  groups: readonly T3ThreadGroup[]
  language: string
  now: number
  scope: 'list' | 'ticket'
  show?: (dialog: 'snooze' | 'group') => void
  submit: (input: T3ThreadOrganize) => void
  subject: T3OrganizeSubject
  t: TFunction<'dev'>
}): ContextMenuItem[] {
  const { state } = subject
  const item = (key: string, input: T3ThreadOrganize, detail?: string, blocked?: string): ContextMenuItem => ({
    kind: 'item', id: key, label: t(`t3Organize.${key}`), detail: blocked ?? detail,
    disabled: Boolean(blocked), onSelect: () => submit(input),
  })
  if (state.archived ?? Boolean(state.archivedAt)) return [item('restore', { action: 'unarchive' })]
  const choices = t3SnoozeChoices(now)
  const isSnoozed = Boolean(state.snoozedUntil && Date.parse(state.snoozedUntil) > now)
  const isSettled = state.settled ?? Boolean(state.settledAt)
  const time = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(new Date(choices.monday))
  const blocked = state.ticketHold ? t('t3Organize.blocked.ticket', { ticket: state.ticketHold.key })
    : subject.working ? t('t3Organize.blocked.working') : undefined
  const items: ContextMenuItem[] = []
  if (scope === 'list' && !isSettled) {
    if (isSnoozed) items.push(item('wake', { action: 'unsnooze' }))
    else items.push(item(state.pinned ? 'unpin' : 'pin', { action: state.pinned ? 'unpin' : 'pin' }))
    items.push({ kind: 'submenu', id: 'snooze', label: t(isSnoozed ? 't3Organize.changeTime' : 't3Organize.snooze'),
      items: [
        item('snoozeIn3Hours', { action: 'snooze', snoozedUntil: choices.in3Hours }),
        ...(choices.tomorrow ? [{ ...item('snoozeTomorrow', { action: 'snooze', snoozedUntil: choices.tomorrow }),
          label: t('t3Organize.snoozeTomorrow', { time }) } as ContextMenuItem] : []),
        { ...item('snoozeMonday', { action: 'snooze', snoozedUntil: choices.monday }),
          label: t('t3Organize.snoozeMonday', { time }) } as ContextMenuItem,
        ...(show ? [{ kind: 'item' as const, id: 'pick', label: t('t3Organize.snoozePick'),
          onSelect: () => show('snooze') }] : []),
      ] })
  }
  items.push(isSettled ? item('unsettle', { action: 'unsettle' })
    : item('settle', { action: 'settle' }, t('t3Organize.settleDetail'), blocked))
  items.push(state.supportsGroups
    ? { kind: 'submenu', id: 'group', label: t('t3Organize.group'), items: [
        ...groups.map((group): ContextMenuItem => ({ kind: 'radio', id: group.id, label: group.name,
          leading: <T3GroupMark group={group} />, checked: group.id === state.group?.id,
          onSelect: () => submit({ action: 'group', group }) })),
        { kind: 'radio', id: 'no-group', label: t('t3Organize.noGroup'), checked: !state.group,
          onSelect: () => submit({ action: 'ungroup' }) },
        ...(show ? [{ kind: 'separator' as const }, { kind: 'item' as const, id: 'new-group',
          label: t('t3Organize.newGroup'), onSelect: () => show('group') }] : []),
      ] }
    : item('group', { action: 'ungroup' }, undefined, state.groupsAvailability === 'disabled'
      ? t('t3Organize.error.groupsDisabled', { computer: subject.computer })
      : t('t3Organize.blocked.version', { computer: subject.computer })))
  if (state.supportsArchive) items.push({ kind: 'separator' }, item('archive', { action: 'archive' }, undefined, blocked))
  return items
}

const ICONS: Record<string, IconName> = {
  archive: 'archive', group: 'layers', pin: 'pin', settle: 'check', snooze: 'clock', unpin: 'pinOff',
}

/** The same choices for the phone's own list, which has no second line to say why one is greyed. */
export const toSidebarActions = (items: readonly ContextMenuItem[], parent?: IconName): SidebarMenuAction[] =>
  items.flatMap((item): SidebarMenuAction[] => {
    if (item.kind === 'separator' || item.kind === 'heading') return []
    if (item.kind === 'submenu') {
      const icon = ICONS[item.id] ?? 'layers'
      const items = toSidebarActions(item.items, icon)
      return [{ icon, id: item.id, label: item.label, items, onPress: () => undefined }]
    }
    if (item.kind === 'radio') {
      return [{ icon: item.checked ? 'check' : parent ?? 'layers', id: item.id, label: item.label, onPress: item.onSelect }]
    }
    return [{
      disabled: item.disabled, icon: ICONS[item.id] ?? parent ?? 'refresh', id: item.id, onPress: item.onSelect,
      label: item.disabled && item.detail ? `${item.label} · ${item.detail}` : item.label,
    }]
  })

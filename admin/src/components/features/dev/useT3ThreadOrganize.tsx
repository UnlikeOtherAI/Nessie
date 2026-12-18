import { useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { T3ThreadGroupNameSchema, type DevSessionOrganize,
  type T3ThreadGroup, type T3ThreadOrganize, type T3ThreadOrganizeResult } from '@nessie/schemas'
import { useT3OrganizeMutation, useT3OrganizePending, type T3OrganizeTarget } from '../../../facades/executors/t3-organize'
import { foldGroupName } from '../../../lib/t3-thread-groups'
import { localTimeZone, t3SnoozeChoices } from '../../../lib/local-datetime'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { ActionMenuButton } from '../../shared/ActionMenuButton'
import { Input } from '../../shared/FormControls'
import { FormDialog } from '../../shared/FormDialog'
import { FormField } from '../../shared/FormField'
import { MomentDialog } from '../../shared/MomentDialog'
import { PROJECT_BADGE_STYLES } from './T3ProviderIcons'

export type T3OrganizeSubject = {
  target: T3OrganizeTarget; title: string; computer: string; working: boolean
  state: Partial<DevSessionOrganize>
}
type Failed = Extract<T3ThreadOrganizeResult, { ok: false }>
const ERRORS = {
  groups_unsupported: 'groupsUnsupported', groups_disabled: 'groupsDisabled',
  organize_unsupported: 'organizeUnsupported', access_too_low: 'accessTooLow', busy: 'busy',
  offline: 'offline', denied: 'denied', gone: 'gone', refused: 'other', ticket_hold: 'ticketHold',
  approval: 'approval', archived: 'alreadyArchived', group_changed: 'groupChanged', not_sent: 'notSent',
} as const

export function T3GroupMark({ group }: { group: Omit<T3ThreadGroup, 'id'> }) {
  return group.icon?.kind === 'emoji' ? <span aria-hidden="true">{group.icon.emoji}</span>
    : <span aria-hidden="true" className="inline-block size-2 shrink-0 rounded-full"
      style={{ backgroundColor: PROJECT_BADGE_STYLES[group.color ?? 'gray'].fg }} />
}

export function useT3ThreadOrganize(subject: T3OrganizeSubject | null,
  groups: readonly T3ThreadGroup[], scope: 'list' | 'ticket', onMoved?: () => void) {
  const { t, i18n } = useTranslation('dev')
  const { pushToast } = useToasts()
  const openRoute = useOpenRoute()
  const mutation = useT3OrganizeMutation()
  const [dialog, setDialog] = useState<'snooze' | 'group' | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const inFlight = useRef(false)
  const close = () => { setDialog(null); setError(undefined) }
  const show = (kind: 'snooze' | 'group') => { setDialog(kind); setName(''); setError(undefined) }
  const label = t('t3Organize.menu', { title: subject?.title ?? '' })
  const pending = useT3OrganizePending(subject?.target ?? null)

  const fail = ({ code, ticketHold, reason }: Failed, dialogOpen: boolean) => {
    if (!subject) return
    if (code === 'unknown') {
      pushToast({ title: t('t3Organize.unknown.title', { computer: subject.computer }),
        body: t('t3Organize.unknown.body') })
      return
    }
    const body = code === 'refused' && reason ? reason : code === 'working' ? t('t3Organize.blocked.working')
      : t(`t3Organize.error.${ERRORS[code]}`, { computer: subject.computer, ticket: ticketHold?.key })
    if (dialogOpen) setError(body)
    else pushToast({ title: t('t3Organize.error.title', { title: subject.title }), body,
      ...(ticketHold ? { actionLabel: t('t3Organize.error.openTicket'),
        onOpen: () => void openRoute('/dev/work/' + encodeURIComponent(ticketHold.taskId)) } : {}) })
  }
  const submit = async (input: T3ThreadOrganize, dialogOpen = false) => {
    if (!subject || pending || inFlight.current) return
    inFlight.current = true
    setError(undefined)
    try {
      const result = await mutation.mutateAsync({ target: subject.target, input })
      if (!result.ok) { fail(result, dialogOpen); return }
      close()
      onMoved?.()
    } catch {
      fail({ ok: false, code: 'unknown' }, dialogOpen)
    } finally { inFlight.current = false }
  }
  const item = (key: string, input: T3ThreadOrganize, detail?: string, blocked?: string): ContextMenuItem => ({
    kind: 'item', id: key, label: t(`t3Organize.${key}`), detail: blocked ?? detail,
    disabled: Boolean(blocked), onSelect: () => void submit(input),
  })
  if (!subject?.state.canOrganize) return { items: [], pending, dialogs: null, label }
  const { state } = subject
  const now = Date.now()
  const choices = t3SnoozeChoices(now)
  const isSnoozed = Boolean(state.snoozedUntil && Date.parse(state.snoozedUntil) > now)
  const isSettled = state.settled ?? Boolean(state.settledAt)
  const isArchived = state.archived ?? Boolean(state.archivedAt)
  const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(new Date(choices.monday))
  const blocked = state.ticketHold ? t('t3Organize.blocked.ticket', { ticket: state.ticketHold.key })
    : subject.working ? t('t3Organize.blocked.working') : undefined
  const items: ContextMenuItem[] = []
  if (isArchived) items.push(item('restore', { action: 'unarchive' }))
  else {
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
          { kind: 'item', id: 'pick', label: t('t3Organize.snoozePick'), onSelect: () => show('snooze') },
        ] })
    }
    items.push(isSettled ? item('unsettle', { action: 'unsettle' })
      : item('settle', { action: 'settle' }, t('t3Organize.settleDetail'), blocked))
    items.push(state.supportsGroups
      ? { kind: 'submenu', id: 'group', label: t('t3Organize.group'), items: [
          ...groups.map((group): ContextMenuItem => ({ kind: 'radio', id: group.id, label: group.name,
            leading: <T3GroupMark group={group} />, checked: group.id === state.group?.id,
            onSelect: () => void submit({ action: 'group', group }) })),
          { kind: 'radio', id: 'no-group', label: t('t3Organize.noGroup'), checked: !state.group,
            onSelect: () => void submit({ action: 'ungroup' }) },
          { kind: 'separator' },
          { kind: 'item', id: 'new-group', label: t('t3Organize.newGroup'), onSelect: () => show('group') },
        ] }
      : item('group', { action: 'ungroup' }, undefined, state.groupsAvailability === 'disabled'
        ? t('t3Organize.error.groupsDisabled', { computer: subject.computer })
        : t('t3Organize.blocked.version', { computer: subject.computer })))
    if (state.supportsArchive) items.push({ kind: 'separator' }, item('archive', { action: 'archive' }, undefined, blocked))
  }
  const parsedName = T3ThreadGroupNameSchema.safeParse(name)
  const dialogs = dialog === 'snooze' ? <MomentDialog busy={pending} initial={isSnoozed ? state.snoozedUntil! : choices.in3Hours}
    now={now} onClose={close} onConfirm={snoozedUntil => void submit({ action: 'snooze', snoozedUntil }, true)}
    error={error} words={{ title: t('t3Organize.snoozeDialog.title'),
      lead: <span data-nessie-private="t3-session">{t('t3Organize.snoozeDialog.lead', { title: subject.title })}</span>,
      when: t('t3Organize.snoozeDialog.when'),
      help: t('t3Organize.snoozeDialog.help', { zone: localTimeZone() }), past: t('t3Organize.snoozeDialog.past'),
      confirm: t('t3Organize.snoozeDialog.confirm'), cancel: t('t3Organize.cancel') }} />
    : dialog === 'group' ? <FormDialog open title={t('t3Organize.groupDialog.title')}
      description={t('t3Organize.groupDialog.lead')} error={error} pending={pending} onClose={close}
      cancelLabel={t('t3Organize.cancel')} submitLabel={t('t3Organize.groupDialog.confirm')}
      submitDisabled={!parsedName.success} onSubmit={event => {
        event.preventDefault()
        if (!parsedName.success) return
        const existing = groups.find(group => foldGroupName(group.name) === foldGroupName(parsedName.data))
        void submit(existing ? { action: 'group', group: existing }
          : { action: 'create_group', name: parsedName.data }, true)
      }}>
      <FormField label={t('t3Organize.groupDialog.name')} error={name && !parsedName.success
        ? t('t3Organize.groupDialog.required') : undefined}>
        <Input autoFocus data-nessie-private="t3-group" value={name} maxLength={80}
          onChange={event => setName(event.target.value)} />
      </FormField>
    </FormDialog> : null
  return { items, pending, dialogs, label }
}

export function T3OrganizeButton({ subject, groups, scope }: {
  subject: T3OrganizeSubject; groups: readonly T3ThreadGroup[]; scope: 'list' | 'ticket'
}) {
  const { items, pending, dialogs, label } = useT3ThreadOrganize(subject, groups, scope)
  return <div data-nessie-private="t3-session-actions" onClick={event => event.stopPropagation()}>
    <ActionMenuButton items={items} label={label} disabled={pending} privateContent
      className="admin-button admin-button-ghost min-h-11 min-w-11" />
    {dialogs}
  </div>
}

export function T3RowOrganizeMenu({ subject, groups, anchor, returnFocusRef }: {
  subject: T3OrganizeSubject | null; groups: readonly T3ThreadGroup[]; anchor: ReturnType<typeof useContextMenu>
  returnFocusRef: RefObject<HTMLElement | null>
}) {
  const { items, dialogs, label } = useT3ThreadOrganize(subject, groups, 'list')
  return <><ContextMenu anchor={anchor.anchor} items={items} label={label} onClose={anchor.close} privateContent
    returnFocusRef={returnFocusRef} />{dialogs}</>
}

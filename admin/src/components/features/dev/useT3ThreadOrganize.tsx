import { useCallback, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { T3ThreadGroupNameSchema, type T3ThreadGroup, type T3ThreadOrganize,
  type T3ThreadOrganizeResult } from '@nessie/schemas'
import { useT3OrganizeMutation, useT3OrganizePending } from '../../../facades/executors/t3-organize'
import { foldGroupName } from '../../../lib/t3-thread-groups'
import { localTimeZone, t3SnoozeChoices } from '../../../lib/local-datetime'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { ActionMenuButton } from '../../shared/ActionMenuButton'
import { Input } from '../../shared/FormControls'
import { FormDialog } from '../../shared/FormDialog'
import { FormField } from '../../shared/FormField'
import { MomentDialog } from '../../shared/MomentDialog'
import { t3OrganizeItems, type T3OrganizeSubject } from './t3-organize-items'

type Failed = Extract<T3ThreadOrganizeResult, { ok: false }>
const ERRORS = {
  groups_unsupported: 'groupsUnsupported', groups_disabled: 'groupsDisabled',
  organize_unsupported: 'organizeUnsupported', access_too_low: 'accessTooLow', busy: 'busy',
  offline: 'offline', denied: 'denied', gone: 'gone', refused: 'other', ticket_hold: 'ticketHold',
  approval: 'approval', archived: 'alreadyArchived', group_changed: 'groupChanged', not_sent: 'notSent',
} as const

/** Sends one change and says what went wrong. `onError` keeps the words inside an open dialog. */
export function useT3OrganizeSubmit() {
  const { t } = useTranslation('dev')
  const { pushToast } = useToasts()
  const openRoute = useOpenRoute()
  const { mutateAsync } = useT3OrganizeMutation()
  return useCallback(async (
    subject: T3OrganizeSubject, input: T3ThreadOrganize, onError?: (message: string) => void,
  ): Promise<boolean> => {
    const fail = ({ code, ticketHold, reason }: Failed) => {
      if (code === 'unknown') {
        pushToast({ title: t('t3Organize.unknown.title', { computer: subject.computer }),
          body: t('t3Organize.unknown.body') })
        return
      }
      const body = code === 'refused' && reason ? reason : code === 'working' ? t('t3Organize.blocked.working')
        : t(`t3Organize.error.${ERRORS[code]}`, { computer: subject.computer, ticket: ticketHold?.key })
      if (onError) onError(body)
      else pushToast({ title: t('t3Organize.error.title', { title: subject.title }), body,
        ...(ticketHold ? { actionLabel: t('t3Organize.error.openTicket'),
          onOpen: () => void openRoute('/dev/work/' + encodeURIComponent(ticketHold.taskId)) } : {}) })
    }
    try {
      const result = await mutateAsync({ target: subject.target, input })
      if (!result.ok) fail(result)
      return result.ok
    } catch {
      fail({ ok: false, code: 'unknown' })
      return false
    }
  }, [mutateAsync, openRoute, pushToast, t])
}

export function useT3ThreadOrganize(subject: T3OrganizeSubject | null,
  groups: readonly T3ThreadGroup[], scope: 'list' | 'ticket', onMoved?: () => void) {
  const { t, i18n } = useTranslation('dev')
  const send = useT3OrganizeSubmit()
  const [dialog, setDialog] = useState<'snooze' | 'group' | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const inFlight = useRef(false)
  const close = () => { setDialog(null); setError(undefined) }
  const show = (kind: 'snooze' | 'group') => { setDialog(kind); setName(''); setError(undefined) }
  const label = t('t3Organize.menu', { title: subject?.title ?? '' })
  const pending = useT3OrganizePending(subject?.target ?? null)

  const submit = async (input: T3ThreadOrganize, dialogOpen = false) => {
    if (!subject || pending || inFlight.current) return
    inFlight.current = true
    setError(undefined)
    const moved = await send(subject, input, dialogOpen ? setError : undefined)
    inFlight.current = false
    if (!moved) return
    close()
    onMoved?.()
  }
  if (!subject?.state.canOrganize) return { items: [], pending, dialogs: null, label }
  const { state } = subject
  const now = Date.now()
  const choices = t3SnoozeChoices(now)
  const isSnoozed = Boolean(state.snoozedUntil && Date.parse(state.snoozedUntil) > now)
  const items = t3OrganizeItems({ groups, language: i18n.language, now, scope, show,
    submit: input => void submit(input), subject, t })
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

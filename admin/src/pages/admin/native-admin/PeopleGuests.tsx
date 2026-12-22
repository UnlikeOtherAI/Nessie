import type { GuestProjectRef } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { useGuestInvitation } from '../../../components/features/settings/GuestInvitationForm'
import { isSeatBillingError } from '../../../components/features/settings/MemberSeatNotice'
import { useFormSubmit } from '../../../facades/forms/form-errors'
import { useRemoveGuest, useSetGuestProjects, useTeamGuests } from '../../../facades/users/project-guests'
import { memberDisplayName } from '../../../lib/member-display-name'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { SeatNotice } from './SeatNotice'

function useProjectPicker() {
  const { t } = useTranslation('settings')
  return (projects: GuestProjectRef[], selected: string[], update: (next: string[]) => void): AdminItem[] => {
    if (!projects.length) return [{ id: 'none', kind: 'empty', label: t('members.guests.noShareable') }]
    const items: AdminItem[] = [{ id: 'projects', kind: 'row', label: t('members.guests.projects'),
      detail: t('members.guests.projectsHint') }]
    for (const project of projects) {
      const checked = selected.includes(project.id)
      items.push({ id: 'project-' + project.id, kind: 'switchRow', label: project.name, checked,
        run: () => update(checked ? selected.filter(id => id !== project.id) : [...selected, project.id]) })
    }
    return items
  }
}

export function InviteGuest({ frame, sheet, teamId }: { frame: AccountFrame; sheet: AdminSheet; teamId?: string }) {
  const { t, guests, invite, form, email, setEmail, name, setName, projectIds, setProjectIds, emailError,
    setEmailError, projectsError, setProjectsError, submit } = useGuestInvitation(teamId, sheet.close)
  const { state } = useAdminList()
  const picker = useProjectPicker()
  const close = () => { if (!form.isPending) sheet.close() }
  const projects = guests.data?.data.shareableProjects ?? []
  const items: AdminItem[] = [...sheet.items,
    { id: 'guest-help', kind: 'notice', label: t('members.guests.inviteHelp') },
    { id: 'guestEmail', form: 'guest', kind: 'field', label: t('members.invite.email'), value: email,
      error: emailError ?? form.fieldErrors.email, required: true, run: values => {
        setEmail(values.guestEmail ?? ''); setEmailError(undefined); form.reset()
      } },
    { id: 'guestName', form: 'guest', kind: 'field', label: t('members.invite.nameOptional'), value: name,
      limit: 120, run: values => setName(values.guestName ?? '') },
    ...state(guests, t('members.guests.loadFailed')) ?? picker(projects, projectIds, next => {
      setProjectIds(next); setProjectsError(undefined)
    }),
    { id: 'seat-help', kind: 'notice', label: t('members.guests.seat') },
  ]
  if (projectsError) items.push({ id: 'projects-error', kind: 'notice', tone: 'danger', label: projectsError })
  if (form.formError && !isSeatBillingError(invite.error)) items.push({ id: 'error', kind: 'notice',
    label: form.formError, tone: 'danger' })
  items.push({ id: 'send', kind: 'button', primary: true,
    label: t(form.isPending ? 'members.invite.sending' : 'members.invite.send'),
    disabled: form.isPending || !guests.isSuccess || projectIds.some(id => !projects.some(p => p.id === id)),
    run: () => void submit(undefined, !z.string().email().safeParse(email.trim()).success) },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: form.isPending, run: close })
  const dialog = { ...sheet, items, close }
  if (form.formError && isSeatBillingError(invite.error)) {
    return <SeatNotice {...frame} sheet={dialog} error={invite.error} />
  }
  return <AdminContent {...frame} sheet={dialog} />
}

export function Guests({ canManage, teamId, ...frame }: AccountFrame & { canManage: boolean; teamId: string }) {
  const { t } = useTranslation('settings')
  const { state } = useAdminList()
  const picker = useProjectPicker()
  const guests = useTeamGuests(teamId)
  const remove = useRemoveGuest(teamId)
  const save = useSetGuestProjects(teamId)
  const form = useFormSubmit(save.mutateAsync)
  const [selected, select] = useState<{ id: string; remove: boolean; projects?: string[] }>()
  const items: AdminItem[] = [...frame.items, { id: 'guests', kind: 'notice', label: t('members.guests.description') }]
  const pending = state(guests, t('members.guests.loadFailed'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  const rows = guests.data?.data.items ?? []
  if (!rows.length) items.push({ id: 'empty', kind: 'empty', label: t('members.guests.empty'),
    detail: t('members.guests.emptyHelp') })
  for (const guest of rows) {
    const id = guest.uoaSub
    items.push({ id: 'guest-' + id, kind: 'row', label: memberDisplayName(guest.displayName, guest.email)
      ?? t('members.unnamed'), detail: [guest.email, guest.userId ? guest.projects.map(project => project.name).join(', ')
      : t('members.guests.notSignedIn')].filter(Boolean).join(' · '),
    choices: canManage ? [
      ...(guest.userId ? [{ id: 'projects', label: t('members.guests.changeProjects'),
        run: () => select({ id, remove: false }) }] : []),
      { id: 'remove', label: t('members.guests.remove'), danger: true, run: () => select({ id, remove: true }) },
    ] : undefined })
  }
  const guest = rows.find(row => row.uoaSub === selected?.id)
  if (!canManage || !guest || !selected || (!selected.remove && !guest.userId)) {
    return <AdminContent {...frame} items={items} />
  }
  const busy = form.isPending || remove.isPending
  const close = () => { if (!busy) { select(undefined); form.reset(); remove.reset() } }
  const name = memberDisplayName(guest.displayName, guest.email) ?? t('members.unnamed')
  const fields: AdminItem[] = []
  if (selected.remove) {
    fields.push({ id: 'help', kind: 'notice', label: t('members.guests.removeBody'), tone: 'warning' })
    if (remove.isError) fields.push({ id: 'failure', kind: 'notice', tone: 'danger', label: t('members.guests.removeFailed') })
    fields.push({ id: 'remove', kind: 'button', label: t('members.guests.remove'), danger: true, disabled: busy,
      run: () => remove.mutate({ uoaSub: guest.uoaSub }, { onSuccess: close }) })
  } else if (guest.userId) {
    const userId = guest.userId
    const offered = guests.data?.data.shareableProjects ?? []
    const all = [...offered, ...guest.projects.filter(own => !offered.some(project => project.id === own.id))]
    const ids = selected.projects ?? guest.projects.map(own => own.id)
    fields.push(...picker(all, ids, projects => select({ ...selected, projects })))
    if (!ids.length || form.formError) fields.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: form.formError || t('members.guests.projectsRequired') })
    fields.push({ id: 'save', kind: 'button', label: t('members.guests.saveProjects'), primary: true,
      disabled: busy || !ids.length || ids.some(id => !all.some(project => project.id === id)),
      run: () => void form.submit({ userId, projectIds: ids }).then(result => { if (result) close() }) })
  }
  fields.push({ id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: close })
  const title = t(selected.remove ? 'members.guests.removeTitle' : 'members.guests.changeProjectsFor', { name })
  return <AdminContent {...frame} items={items} sheet={{ title, items: fields, close }} />
}

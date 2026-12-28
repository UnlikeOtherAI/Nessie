import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TeamGuest, TeamGuestsResponse } from '@nessie/schemas'

import { memberDisplayName } from '../../../lib/member-display-name'
import { Dialog } from '../../shared/Dialog'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { EmptyState } from '../../shared/EmptyState'
import { FormActions, FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { useFormSubmit } from '../../../facades/forms/form-errors'
import { useRemoveGuest, useSetGuestProjects, useTeamGuests } from '../../../facades/users/project-guests'
import { useToasts } from '../../../providers/ToastProvider'
import { GuestProjectPicker, selectedGuestProjects } from './GuestProjectPicker'

/**
 * Admin › People › Guests (docs/standards/project-guests.md): the people
 * from outside the team, each with the projects they work in. A team owner or
 * admin changes those projects or removes the guest here.
 */
export const TeamGuestsPanel = ({ canManage, teamId }: { canManage: boolean; teamId: string }) => {
  const { t } = useTranslation('settings')
  const guests = useTeamGuests(teamId)

  return (
    <>
      <div className="mb-3.5">
        <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">{t('members.guests.title')}</h2>
        <p className="mt-1 text-sm text-[color:var(--tx2)]">{t('members.guests.description')}</p>
      </div>
      <QueryState errorLabel={t('members.guests.loadFailed')} loadingLabel={t('members.guests.loading')} query={guests}>
        {() => guests.data && (
          <GuestList canManage={canManage} key={`${teamId}:${canManage}`} roster={guests.data.data} teamId={teamId} />
        )}
      </QueryState>
    </>
  )
}

// A failed read unmounts the list and its confirmations together. On a successful
// refresh TanStack Query retains unchanged rows, so only a changed guest closes.
const GuestList = ({ canManage, roster, teamId }: {
  canManage: boolean
  roster: TeamGuestsResponse
  teamId: string
}) => {
  const { t } = useTranslation('settings')
  const [editing, setEditing] = useState<TeamGuest | null>(null)
  const [removing, setRemoving] = useState<TeamGuest | null>(null)
  const nameOf = (guest: TeamGuest) => memberDisplayName(guest.displayName, guest.email) ?? t('members.unnamed')
  const { items, shareableProjects } = roster
  if (!items.length) return <EmptyState title={t('members.guests.empty')}>{t('members.guests.emptyHelp')}</EmptyState>
  return (
    <>
      <RowList label={t('members.guests.title')}>
        {items.map((guest) => (
          <Row
            className="px-5 py-3"
            key={guest.uoaSub}
            subtitle={[guest.email, guest.userId
              ? guest.projects.map((project) => project.name).join(', ')
              : t('members.guests.notSignedIn')].filter(Boolean).join(' · ')}
            title={<span className="font-medium">{nameOf(guest)}</span>}
            trailing={canManage ? (
              <span className="flex items-center gap-2">
                {guest.userId ? (
                  <button className="admin-button admin-button-secondary" onClick={() => setEditing(guest)}
                    type="button">{t('members.guests.changeProjects')}</button>
                ) : null}
                <button className="admin-button admin-button-secondary" onClick={() => setRemoving(guest)}
                  type="button">{t('members.guests.remove')}</button>
              </span>
            ) : undefined}
          />
        ))}
      </RowList>
      {editing && items.includes(editing) && (
        <GuestProjectsDialog
          guest={editing} onClose={() => setEditing(null)} projects={shareableProjects} teamId={teamId}
        />
      )}
      {removing && items.includes(removing) && (
        <RemoveGuestDialog guest={removing} name={nameOf(removing)} onClose={() => setRemoving(null)} teamId={teamId} />
      )}
    </>
  )
}

const GuestProjectsDialog = ({ guest, onClose, projects, teamId }: {
  guest: TeamGuest
  onClose: () => void
  projects: TeamGuest['projects']
  teamId: string
}) => {
  const { t } = useTranslation('settings')
  const { pushToast } = useToasts()
  const save = useSetGuestProjects(teamId)
  const form = useFormSubmit(save.mutateAsync)
  const [selected, setSelected] = useState(() => guest.projects.map(({ id }) => id))
  const [error, setError] = useState<string | undefined>()
  // Projects they are in already stay listed, even ones the caller could not give them.
  const offered = [...projects, ...guest.projects.filter((own) => !projects.some((p) => p.id === own.id))]
  const current = selectedGuestProjects(offered, selected)
  const submit = async () => {
    if (!guest.userId) return
    if (current.length === 0) {
      setError(t('members.guests.projectsRequired'))
      return
    }
    if (!(await form.submit({ userId: guest.userId, projectIds: current }))) return
    pushToast({ title: t('members.guests.saved'), body: guest.displayName ?? guest.email ?? '' })
    onClose()
  }
  return (
    <Dialog dismissDisabled={form.isPending} onClose={onClose} open
      title={t('members.guests.changeProjectsFor', { name: guest.displayName ?? guest.email ?? '' })}>
      <div className="space-y-4">
        <GuestProjectPicker error={error ?? form.fieldErrors.projectIds} onChange={(next) => {
          setSelected(next)
          setError(undefined)
          form.reset()
        }} projects={offered} selected={current} />
        <FormError>{form.formError}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={form.isPending} onClick={onClose}
            type="button">{t('common.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={form.isPending}
            onClick={() => void submit()} type="button">{t('members.guests.saveProjects')}</button>
        </FormActions>
      </div>
    </Dialog>
  )
}

const RemoveGuestDialog = ({ guest, name, onClose, teamId }: {
  guest: TeamGuest
  name: string
  onClose: () => void
  teamId: string
}) => {
  const { t } = useTranslation('settings')
  const { pushToast } = useToasts()
  const remove = useRemoveGuest(teamId)
  const confirm = async () => {
    try {
      await remove.mutateAsync({ uoaSub: guest.uoaSub })
      pushToast({ title: t('members.guests.removed'), body: name })
      onClose()
    } catch {
      pushToast({ title: t('members.guests.removeFailed'), body: name })
    }
  }
  return (
    <ConfirmDialog
      body={t('members.guests.removeBody')}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('members.guests.remove')}
      destructive
      onCancel={onClose}
      onConfirm={() => void confirm()}
      open
      pending={remove.isPending}
      title={t('members.guests.removeTitle', { name })}
    />
  )
}

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TeamGuest } from '@nessie/schemas'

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
import { GuestProjectPicker } from './GuestProjectPicker'

/**
 * Admin › People › Guests (docs/plans/2026-12-17-project-guests): the people
 * from outside the team, each with the projects they work in. A team owner or
 * admin changes those projects or removes the guest here.
 */
export const TeamGuestsPanel = ({ canManage, teamId }: { canManage: boolean; teamId: string }) => {
  const { t } = useTranslation('settings')
  const guests = useTeamGuests(teamId)
  const [editing, setEditing] = useState<TeamGuest | null>(null)
  const [removing, setRemoving] = useState<TeamGuest | null>(null)
  const items = guests.data?.data.items ?? []
  const nameOf = (guest: TeamGuest) => memberDisplayName(guest.displayName, guest.email) ?? t('members.unnamed')

  return (
    <>
      <div className="mb-3.5">
        <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">{t('members.guests.title')}</h2>
        <p className="mt-1 text-sm text-[color:var(--tx2)]">{t('members.guests.description')}</p>
      </div>
      <QueryState errorLabel={t('members.guests.loadFailed')} loadingLabel={t('members.guests.loading')} query={guests}>
        {() => items.length === 0 ? (
          <EmptyState title={t('members.guests.empty')}>{t('members.guests.emptyHelp')}</EmptyState>
        ) : (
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
        )}
      </QueryState>
      <GuestProjectsDialog
        guest={editing}
        onClose={() => setEditing(null)}
        projects={guests.data?.data.shareableProjects ?? []}
        teamId={teamId}
      />
      <RemoveGuestDialog guest={removing} name={removing ? nameOf(removing) : ''} onClose={() => setRemoving(null)}
        teamId={teamId} />
    </>
  )
}

const GuestProjectsDialog = ({ guest, onClose, projects, teamId }: {
  guest: TeamGuest | null
  onClose: () => void
  projects: TeamGuest['projects']
  teamId: string
}) => {
  const { t } = useTranslation('settings')
  const { pushToast } = useToasts()
  const save = useSetGuestProjects(teamId)
  const form = useFormSubmit(save.mutateAsync)
  const [selected, setSelected] = useState<string[] | null>(null)
  const [error, setError] = useState<string | undefined>()
  const current = selected ?? guest?.projects.map((project) => project.id) ?? []
  // Projects they are in already stay listed, even ones the caller could not give them.
  const offered = [...projects, ...(guest?.projects ?? []).filter((own) => !projects.some((p) => p.id === own.id))]
  const close = () => {
    setSelected(null)
    setError(undefined)
    form.reset()
    onClose()
  }
  const submit = async () => {
    if (!guest?.userId) return
    if (current.length === 0) {
      setError(t('members.guests.projectsRequired'))
      return
    }
    if (!(await form.submit({ userId: guest.userId, projectIds: current }))) return
    pushToast({ title: t('members.guests.saved'), body: guest.displayName ?? guest.email ?? '' })
    close()
  }
  return (
    <Dialog dismissDisabled={form.isPending} onClose={close} open={guest !== null}
      title={t('members.guests.changeProjectsFor', { name: guest?.displayName ?? guest?.email ?? '' })}>
      <div className="space-y-4">
        <GuestProjectPicker error={error} onChange={(next) => {
          setSelected(next)
          setError(undefined)
        }} projects={offered} selected={current} />
        <FormError>{form.formError}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={form.isPending} onClick={close}
            type="button">{t('common.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={form.isPending}
            onClick={() => void submit()} type="button">{t('members.guests.saveProjects')}</button>
        </FormActions>
      </div>
    </Dialog>
  )
}

const RemoveGuestDialog = ({ guest, name, onClose, teamId }: {
  guest: TeamGuest | null
  name: string
  onClose: () => void
  teamId: string
}) => {
  const { t } = useTranslation('settings')
  const { pushToast } = useToasts()
  const remove = useRemoveGuest(teamId)
  const confirm = async () => {
    if (!guest) return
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
      open={guest !== null}
      pending={remove.isPending}
      title={t('members.guests.removeTitle', { name })}
    />
  )
}

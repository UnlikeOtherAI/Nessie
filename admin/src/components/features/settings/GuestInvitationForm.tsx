import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { FormActions, FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'
import { useFormSubmit } from '../../../facades/forms/form-errors'
import { useInviteGuest, useTeamGuests } from '../../../facades/users/project-guests'
import { useToasts } from '../../../providers/ToastProvider'
import { MemberSeatNotice, isSeatBillingError } from './MemberSeatNotice'
import { GuestProjectPicker, selectedGuestProjects } from './GuestProjectPicker'

/**
 * The invite dialog's Guest tab (docs/standards/project-guests.md): an
 * address, an optional name, and the projects they will work in. A project
 * the dialog was opened from is chosen already.
 */
export function useGuestInvitation(teamId: string | undefined, onSent: () => void, projectId?: string) {
  const { t } = useTranslation('settings')
  const { pushToast } = useToasts()
  const guests = useTeamGuests(teamId)
  const invite = useInviteGuest(teamId)
  const form = useFormSubmit(invite.mutateAsync)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [chosen, setProjectIds] = useState<string[]>(projectId ? [projectId] : [])
  const projects = guests.isSuccess ? guests.data.data.shareableProjects : []
  const projectIds = selectedGuestProjects(projects, chosen)
  const canSubmit = !form.isPending && projects.length > 0
  const [emailError, setEmailError] = useState<string | undefined>()
  const [projectsError, setProjectsError] = useState<string | undefined>()

  const submit = async (event?: FormEvent<HTMLFormElement>, invalidEmail = false) => {
    event?.preventDefault()
    if (!canSubmit) return
    const address = email.trim()
    const badEmail = !address ? t('members.invite.emailRequired')
      : invalidEmail || emailRef.current?.validity.typeMismatch ? t('members.invite.emailInvalid') : undefined
    setEmailError(badEmail)
    setProjectsError(projectIds.length === 0 ? t('members.guests.projectsRequired') : undefined)
    if (badEmail || projectIds.length === 0) return
    const result = await form.submit({ email: address, ...(name.trim() ? { name: name.trim() } : {}), projectIds })
    if (!result) return
    pushToast({ title: t('members.feedback.invitationSent'), body: t('members.guests.sentBody', { email: address }) })
    onSent()
  }

  return { t, guests, invite, form, emailRef, email, setEmail, name, setName, projects, projectIds, setProjectIds,
    canSubmit, emailError, setEmailError, projectsError, setProjectsError, submit }
}

export const GuestInvitationForm = ({
  onCancel,
  onSent,
  projectId,
  teamId,
}: {
  onCancel: () => void
  onSent: () => void
  projectId?: string | undefined
  teamId: string | undefined
}) => {
  const { t, guests, invite, form, emailRef, email, setEmail, name, setName, projects, projectIds, setProjectIds,
    canSubmit, emailError, setEmailError, projectsError, setProjectsError, submit,
  } = useGuestInvitation(teamId, onSent, projectId)
  return (
    <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
      <p className="text-sm text-[color:var(--tx2)]">{t('members.guests.inviteHelp')}</p>
      <FormField error={emailError ?? form.fieldErrors.email} id="guest-email" label={t('members.invite.email')} required>
        <Input
          autoComplete="email"
          id="guest-email"
          onChange={(event) => {
            setEmail(event.target.value)
            setEmailError(undefined)
            form.reset()
          }}
          ref={emailRef}
          type="email"
          value={email}
        />
      </FormField>
      <div className="space-y-2">
        <label className="block text-sm font-medium text-[color:var(--tx)]" htmlFor="guest-name">
          {t('members.invite.nameOptional')}
        </label>
        <Input id="guest-name" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
      </div>
      <QueryState errorLabel={t('members.guests.loadFailed')} loadingLabel={t('members.guests.loading')} query={guests}>
        {() => (
          <GuestProjectPicker
            error={projectsError ?? form.fieldErrors.projectIds}
            onChange={(next) => {
              setProjectIds(next)
              setProjectsError(undefined)
              form.reset()
            }}
            projects={projects}
            selected={projectIds}
          />
        )}
      </QueryState>
      <p className="text-xs text-[color:var(--tx3)]">{t('members.guests.seat')}</p>
      {form.formError && isSeatBillingError(invite.error)
        ? <MemberSeatNotice error={invite.error} onClose={onCancel} />
        : <FormError>{form.formError}</FormError>}
      <FormActions>
        <button className="admin-button admin-button-secondary" disabled={form.isPending} onClick={onCancel} type="button">
          {t('common.cancel')}
        </button>
        <button className="admin-button admin-button-primary" disabled={!canSubmit} type="submit">
          {form.isPending ? t('members.invite.sending') : t('members.invite.send')}
        </button>
      </FormActions>
    </form>
  )
}

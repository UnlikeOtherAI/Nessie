import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { FormError } from '../../components/shared/FormActions'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { useFormSubmit } from '../../facades/forms/form-errors'
import { useInviteMember } from '../../facades/users/member-roster'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyFormDialog } from '../shell'
import { SeatNotice } from './SeatNotice'

export type GrownUpRole = 'parent' | 'grown-up'
const PARENT_TEAM_ROLE = 'admin'

export const InviteGrownUpDialog = ({ adults, initialRole = 'grown-up', onClose, onSent, open }: {
  adults: number; initialRole?: GrownUpRole; onClose: () => void; onSent?: (email: string) => void; open: boolean
}) => {
  const { t } = useTranslation('family-parents')
  const { me } = useAuthSession()
  const invite = useInviteMember('team', me?.context.teamId)
  const form = useFormSubmit(invite.mutateAsync)
  const [role, setRole] = useState<GrownUpRole>(initialRole)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const resetForm = form.reset

  useEffect(() => {
    if (open) return
    setRole(initialRole); setEmail(''); setName(''); setEmailError(null); resetForm()
  }, [initialRole, open, resetForm])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const address = email.trim()
    if (!address || emailRef.current?.validity.typeMismatch) {
      setEmailError(t(address ? 'invite.emailInvalid' : 'invite.emailRequired'))
      return
    }
    setEmailError(null)
    const sent = await form.submit({
      email: address,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(role === 'parent' ? { teamRole: PARENT_TEAM_ROLE } : {}),
    })
    if (!sent) return
    onSent?.(address); onClose()
  }

  return (
    <FamilyFormDialog
      cancelLabel={t('invite.cancel')}
      error={<FormError>{form.formError}</FormError>}
      initialFocusRef={emailRef}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open={open}
      pending={form.isPending}
      pendingLabel={t('invite.sending')}
      submitLabel={t('invite.send')}
      title={t('invite.title')}
    >
      <fieldset className="fpar-choices">
        <legend className="fpar-legend">{t('invite.who')}</legend>
        {(['parent', 'grown-up'] as const).map((value) => (
          <label className="fpar-choice" data-on={role === value || undefined} key={value}>
            <input checked={role === value} name="fpar-invite-role" onChange={() => setRole(value)} type="radio" value={value} />
            <span>
              <b>{t(`invite.roles.${value}.label`)}</b>
              <small>{t(`invite.roles.${value}.hint`)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <FormField error={emailError ?? form.fieldErrors.email} id="fpar-invite-email" label={t('invite.email')} required>
        <Input autoComplete="email" id="fpar-invite-email" onChange={(event) => setEmail(event.target.value)}
          ref={emailRef} type="email" value={email} />
      </FormField>
      <FormField id="fpar-invite-name" label={t('invite.nameOptional')}>
        <Input id="fpar-invite-name" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
      </FormField>
      <SeatNotice adults={adults} />
    </FamilyFormDialog>
  )
}

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../components/shared/Dialog'
import { FormError } from '../../components/shared/FormActions'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { useFormSubmit } from '../../facades/forms/form-errors'
import { useInviteMember } from '../../facades/users/member-roster'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton } from '../shell'
import { SeatNotice } from './SeatNotice'

/** A parent is one of the team's admins; another grown-up is an ordinary member. */
export type GrownUpRole = 'parent' | 'grown-up'

/** The team role an invitation asks for: UOA's `admin` for a parent, its default (member) otherwise. */
const PARENT_TEAM_ROLE = 'admin'

/**
 * Invite a grown-up by email, as a parent or as another grown-up
 * (`mockups/i-people.html`), through the team's existing invitation
 * (`POST /api/team/invitations`, relayed to UnlikeOtherAI, which sends it and
 * owns it). Before sending it says what one more grown-up costs. Built to be
 * placed by any family screen: People here, and Setup's first-run steps.
 *
 * `adults` is how many grown-ups the family has, invitations waiting included,
 * so the notice can say whether this one is in the plan.
 */
export const InviteGrownUpDialog = ({ adults, initialRole = 'grown-up', onClose, onSent, open }: {
  adults: number
  initialRole?: GrownUpRole
  onClose: () => void
  onSent?: (email: string) => void
  open: boolean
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
    setRole(initialRole)
    setEmail('')
    setName('')
    setEmailError(null)
    resetForm()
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
    onSent?.(address)
    onClose()
  }

  return (
    <Dialog initialFocusRef={emailRef} onClose={onClose} open={open} title={t('invite.title')}
      dismissDisabled={form.isPending}>
      <form className="fpar-form" noValidate onSubmit={(event) => void submit(event)}>
        <fieldset className="fpar-choices">
          <legend className="fpar-legend">{t('invite.who')}</legend>
          {(['parent', 'grown-up'] as const).map((value) => (
            <label className="fpar-choice" data-on={role === value || undefined} key={value}>
              <input checked={role === value} name="fpar-invite-role" onChange={() => setRole(value)}
                type="radio" value={value} />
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
        <SeatNotice adults={adults} name={name || null} />
        <FormError>{form.formError}</FormError>
        <div className="fpar-form-actions">
          <FamilyButton disabled={form.isPending} onClick={onClose} tone="quiet">{t('invite.cancel')}</FamilyButton>
          <FamilyButton disabled={form.isPending} type="submit">
            {form.isPending ? t('invite.sending') : t('invite.send')}
          </FamilyButton>
        </div>
      </form>
    </Dialog>
  )
}

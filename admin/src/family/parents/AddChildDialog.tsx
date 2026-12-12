import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SUPERVISION_AGE_BANDS, type SupervisionAgeBand } from '@nessie/schemas'

import { FormError } from '../../components/shared/FormActions'
import { Input, Select } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { useFormSubmit } from '../../facades/forms/form-errors'
import { useInviteMember } from '../../facades/users/member-roster'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyFormDialog } from '../shell'

export const AddChildDialog = ({ onClose, onSent, open }: {
  onClose: () => void; onSent?: (email: string) => void; open: boolean
}) => {
  const { t } = useTranslation('family-parents')
  const { t: shellT } = useTranslation('family-shell')
  const { me } = useAuthSession()
  const invite = useInviteMember('team', me?.context.teamId)
  const form = useFormSubmit(invite.mutateAsync)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [ageBand, setAgeBand] = useState<SupervisionAgeBand | ''>('')
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({})
  const nameRef = useRef<HTMLInputElement | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const resetForm = form.reset

  useEffect(() => {
    if (open) return
    setName(''); setEmail(''); setAgeBand(''); setErrors({}); resetForm()
  }, [open, resetForm])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const address = email.trim()
    const next = {
      ...(name.trim() ? {} : { name: t('child.nameRequired') }),
      ...(!address ? { email: t('invite.emailRequired') }
        : emailRef.current?.validity.typeMismatch ? { email: t('invite.emailInvalid') } : {}),
    }
    setErrors(next)
    if (next.name || next.email) return
    const sent = await form.submit({ email: address, name: name.trim(), supervision: { ageBand: ageBand || null } })
    if (!sent) return
    onSent?.(address); onClose()
  }

  return (
    <FamilyFormDialog
      cancelLabel={t('invite.cancel')}
      error={<FormError>{form.formError}</FormError>}
      initialFocusRef={nameRef}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open={open}
      pending={form.isPending}
      pendingLabel={t('invite.sending')}
      submitLabel={t('child.send')}
      title={t('child.title')}
    >
      <FormField error={errors.name} id="fpar-child-name" label={t('child.name')} required>
        <Input autoComplete="off" id="fpar-child-name" maxLength={120} onChange={(event) => setName(event.target.value)}
          ref={nameRef} value={name} />
      </FormField>
      <FormField error={errors.email ?? form.fieldErrors.email} help={t('child.emailHint')} id="fpar-child-email"
        label={t('invite.email')} required>
        <Input autoComplete="off" id="fpar-child-email" onChange={(event) => setEmail(event.target.value)}
          ref={emailRef} type="email" value={email} />
      </FormField>
      <FormField help={shellT('supervision.ageBandHint')} id="fpar-child-age" label={shellT('supervision.ageBand')}>
        <Select id="fpar-child-age" onChange={(event) => setAgeBand(event.target.value as SupervisionAgeBand | '')} value={ageBand}>
          <option value="">{shellT('supervision.ageBandNone')}</option>
          {SUPERVISION_AGE_BANDS.map((band) => (
            <option key={band} value={band}>{shellT(`supervision.ageBands.${band}`)}</option>
          ))}
        </Select>
      </FormField>
      <p className="fpar-seat" data-testid="fpar-child-notice">{t('child.notice', { name: name.trim() || t('child.them') })}</p>
    </FamilyFormDialog>
  )
}

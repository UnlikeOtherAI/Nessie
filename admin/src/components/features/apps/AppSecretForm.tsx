import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { appText } from '../../../i18n/apps'
import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { FormActions } from '../../shared/FormActions'

/** Shared by Apps and its chat doorway. Plaintext is cleared before submission. */
export const AppSecretForm = ({ children, pending, onSubmit, onCancel, inputRef, serverError }: {
  children?: ReactNode
  inputRef?: RefObject<HTMLInputElement | null>
  serverError?: string
  pending: boolean
  onSubmit: (secret: string) => void
  onCancel?: () => void
}) => {
  const [secret, setSecret] = useState('')
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useTranscriptRowRetention(Boolean(secret) || pending)
  return <form className="grid gap-4" noValidate onSubmit={event => {
    event.preventDefault(); event.stopPropagation()
    if (!secret.trim()) { setError(appText('secret.enterKey')); (inputRef ?? field).current?.focus(); return }
    const value = secret.trim()
    setSecret(''); setError(''); onSubmit(value)
  }}>
    {children}
    <FormField error={error || serverError} label={appText('secret.keyLabel')}>
      <Input autoComplete="new-password" type="password" value={secret} ref={inputRef ?? field} disabled={pending}
        onChange={event => { setError(''); setSecret(event.target.value) }} />
    </FormField>
    <FormActions>
      {onCancel ? <button className="admin-button admin-button-secondary" type="button" disabled={pending}
        onClick={onCancel}>{appText('connect.cancel')}</button> : null}
      <button className="admin-button admin-button-primary" type="submit" disabled={pending}>
        {appText(pending ? 'secret.saving' : 'secret.save')}
      </button>
    </FormActions>
  </form>
}

import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppOAuthClientInput } from '@nessie/schemas'
import { appText } from '../../i18n/apps'
import { FormField } from './FormField'
import { Input } from './FormControls'

/** The same masked, transient client form in Apps and conversation setup cards. */
export const OAuthClientForm = ({ onSubmit, pending, secretRequired = true, secretHelp, onRetainChange }: {
  onSubmit: (client: AppOAuthClientInput) => void
  pending: boolean
  secretRequired?: boolean
  secretHelp: string
  onRetainChange?: (retained: boolean) => void
}) => {
  const { t } = useTranslation('common')
  const idField = useId()
  const secretField = useId()
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [errors, setErrors] = useState<{ clientId?: string; clientSecret?: string }>({})
  useEffect(() => onRetainChange?.(Boolean(clientId || clientSecret) || pending),
    [clientId, clientSecret, pending, onRetainChange])
  return (
    <form className="grid gap-2" data-testid="app-setup-own-app" noValidate
      onClick={event => event.stopPropagation()} onSubmit={event => {
        event.preventDefault(); event.stopPropagation()
        const next = { ...(!clientId.trim() ? { clientId: t('required') } : {}),
          ...(secretRequired && !clientSecret.trim() ? { clientSecret: t('required') } : {}) }
        setErrors(next)
        if (Object.keys(next).length) return
        const client = { clientId: clientId.trim(), ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}) }
        setClientSecret('')
        onSubmit(client)
      }}>
      <FormField id={idField} label={appText('oauthClient.clientId')} required error={errors.clientId}>
        <Input id={idField} autoComplete="off" disabled={pending} required value={clientId}
          onChange={event => { setErrors(current => ({ ...current, clientId: undefined })); setClientId(event.target.value) }} />
      </FormField>
      <FormField id={secretField} label={appText('oauthClient.clientSecret')} required={secretRequired}
        error={errors.clientSecret} help={secretHelp}>
        <Input id={secretField} type="password" autoComplete="off" disabled={pending} required={secretRequired}
          value={clientSecret} onChange={event => {
            setErrors(current => ({ ...current, clientSecret: undefined })); setClientSecret(event.target.value)
          }} />
      </FormField>
      <div><button className="admin-button admin-button-primary" disabled={pending} type="submit">
        {appText(pending ? 'oauthClient.saving' : 'oauthClient.save')}
      </button></div>
    </form>
  )
}

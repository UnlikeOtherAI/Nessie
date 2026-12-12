import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { MailboxConnectionScope } from '../../../lib/api-client'
import { Button } from '../../primitives/Button'
import { FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { MailboxConnectionIdentityFields } from './MailboxConnectionIdentityFields'
import { MailboxTechnicalDetails } from './MailboxTechnicalDetails'

type ServerStepValues = {
  label: string
  password: string
  server: string
  username: string
}

type MailboxServerStepProps = {
  address: string
  error: string | null
  onAdvanced: () => void
  onBack: () => void
  onChange: <K extends keyof ServerStepValues>(key: K, value: ServerStepValues[K]) => void
  onConnect: (event: FormEvent<HTMLFormElement>) => void
  pending: boolean
  scope: MailboxConnectionScope
  teamId: string
  technicalDetails: string[]
  values: ServerStepValues
}

/** The second rung: one mail server, password, and optional username. */
export const MailboxServerStep = ({
  address,
  error,
  onAdvanced,
  onBack,
  onChange,
  onConnect,
  pending,
  scope,
  teamId,
  technicalDetails,
  values,
}: MailboxServerStepProps) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [fieldErrors, setFieldErrors] = useState<{ server?: string; password?: string }>({})
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const errors = {
      ...(!values.server.trim() ? { server: commonT('required') } : {}),
      ...(!values.password ? { password: commonT('required') } : {}),
    }
    setFieldErrors(errors)
    if (!Object.keys(errors).length) onConnect(event)
  }
  return (
    <form className="grid gap-5" noValidate onSubmit={submit}>
      <div className="grid gap-1">
        <h3 className="text-lg font-semibold text-[color:var(--tx)]">{t('setup.whereMail')}</h3>
        <p className="text-sm text-[color:var(--tx2)]">{t('setup.portsExplain', { address })}</p>
      </div>
      <FormField error={fieldErrors.server} label={t('setup.mailServer')} required>
        <Input autoCapitalize="none" autoFocus
          onChange={(event) => {
            setFieldErrors((current) => ({ ...current, server: undefined }))
            onChange('server', event.target.value)
          }}
          placeholder="mail.company.com" required value={values.server} />
        <span className="text-xs text-[color:var(--tx3)]">{t('setup.serverHint')}</span>
      </FormField>
      <FormField error={fieldErrors.password} label={t('setup.password')} required>
        <Input autoComplete="current-password"
          onChange={(event) => {
            setFieldErrors((current) => ({ ...current, password: undefined }))
            onChange('password', event.target.value)
          }}
          required type="password" value={values.password} />
      </FormField>
      <label className="grid gap-1 text-sm">
        <span className="text-[color:var(--tx2)]">{t('setup.username')}</span>
        <input autoComplete="username" className="admin-input"
          onChange={(event) => onChange('username', event.target.value)}
          placeholder={address || t('setup.usualEmail')} value={values.username} />
      </label>
      <MailboxConnectionIdentityFields label={values.label} onLabelChange={(v) => onChange('label', v)} scope={scope} />
      {error ? (
        <div className="grid gap-1">
          <FormError>{error}</FormError>
          <MailboxTechnicalDetails lines={technicalDetails} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || (scope === 'team' && !teamId)} type="submit" variant="primary">
          {pending ? t('setup.connecting') : t('setup.connect')}
        </Button>
        <Button onClick={onAdvanced}>{t('setup.advanced')}</Button>
        <Button onClick={onBack}>{t('setup.back')}</Button>
      </div>
    </form>
  )
}

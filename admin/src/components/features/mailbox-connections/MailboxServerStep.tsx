import { useTranslation } from 'react-i18next'
import { useState, type FormEvent } from 'react'

import type { MailboxConnectionScope } from '../../../lib/api-client'
import { FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { MailboxConnectionIdentityFields } from './MailboxConnectionIdentityFields'
import { MailboxTechnicalDetails } from './MailboxTechnicalDetails'

type MailboxServerStepProps = {
  address: string
  error: string | null
  label: string
  onAdvanced: () => void
  onBack: () => void
  onConnect: (event: FormEvent<HTMLFormElement>) => void
  onLabelChange: (value: string) => void
  onPasswordChange: (value: string) => void
  onServerChange: (value: string) => void
  onUsernameChange: (value: string) => void
  password: string
  pending: boolean
  scope: MailboxConnectionScope
  server: string
  teamId: string
  technicalDetails: string[]
  username: string
}

/**
 * The second rung: one mail server, and nothing else.
 *
 * This is the screen that used to be the ten-field advanced form. Somebody who
 * knows where their mail lives knows a hostname — `mail.company.com` — and
 * essentially never knows which of IMAP's two ports and SMTP's three their
 * provider chose, or whether each wants TLS or STARTTLS. Asking for six values
 * to obtain one fact produced forms filled in by guesswork, so the server
 * resolves the rest by trying the standard endpoints on the host named here.
 *
 * Username is offered because it is the one thing that genuinely varies and
 * cannot be derived — plenty of servers want `person` rather than
 * `person@company.com` — but it stays optional and defaults to the address.
 */
export const MailboxServerStep = ({
  address,
  error,
  label,
  onAdvanced,
  onBack,
  onConnect,
  onLabelChange,
  onPasswordChange,
  onServerChange,
  onUsernameChange,
  password,
  pending,
  scope,
  server,
  teamId,
  technicalDetails,
  username,
}: MailboxServerStepProps) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [fieldErrors, setFieldErrors] = useState<{ server?: string; password?: string }>({})
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const errors = {
      ...(!server.trim() ? { server: commonT('required') } : {}),
      ...(!password ? { password: commonT('required') } : {}),
    }
    setFieldErrors(errors)
    if (!Object.keys(errors).length) onConnect(event)
  }
  return (
  <form className="grid gap-5" noValidate onSubmit={submit}>
    <div className="grid gap-1">
      <h3 className="text-lg font-semibold text-[color:var(--tx)]">{t('setup.whereMail')}</h3>
      <p className="text-sm text-[color:var(--tx2)]">
        {t('setup.portsExplain', { address })}
      </p>
    </div>

    <FormField error={fieldErrors.server} label={t('setup.mailServer')} required>
      <Input
        autoCapitalize="none"
        autoFocus
        onChange={(event) => {
          setFieldErrors((current) => ({ ...current, server: undefined }))
          onServerChange(event.target.value)
        }}
        placeholder="mail.company.com"
        required
        value={server}
      />
      <span className="text-xs text-[color:var(--tx3)]">
        {t('setup.serverHint')}
      </span>
    </FormField>

    <FormField error={fieldErrors.password} label={t('setup.password')} required>
      <Input
        autoComplete="current-password"
        onChange={(event) => {
          setFieldErrors((current) => ({ ...current, password: undefined }))
          onPasswordChange(event.target.value)
        }}
        required
        type="password"
        value={password}
      />
    </FormField>

    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)">{t('setup.username')}</span>
      <input
        autoComplete="username"
        className="admin-input"
        onChange={(event) => onUsernameChange(event.target.value)}
        placeholder={address || t('setup.usualEmail')}
        value={username}
      />
    </label>

    <MailboxConnectionIdentityFields
      label={label}
      onLabelChange={onLabelChange}
      scope={scope}
    />

    {error ? (
      <div className="grid gap-1">
        <FormError>{error}</FormError>
        <MailboxTechnicalDetails lines={technicalDetails} />
      </div>
    ) : null}

    <div className="flex flex-wrap gap-2">
      <button
        className="admin-button admin-button-primary"
        disabled={pending || (scope === 'team' && !teamId)}
        type="submit"
      >
        {pending ? t('setup.connecting') : t('setup.connect')}
      </button>
      <button className="admin-button admin-button-secondary" onClick={onAdvanced} type="button">
        {t('setup.advanced')}
      </button>
      <button className="admin-button admin-button-secondary" onClick={onBack} type="button">
        {t('setup.back')}
      </button>
    </div>
  </form>
  )
}

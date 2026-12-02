import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FormEvent } from 'react'

import type {
  MailboxConnectionScope,
  MailboxTransportSecurity,
} from '../../../lib/api-client'
import { FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { SwitchRow } from '../../shared/SwitchRow'
import { MailboxConnectionIdentityFields } from './MailboxConnectionIdentityFields'
import { isUsableEmailAddress } from './mailbox-onboarding'

type MailboxManualSettingsProps = {
  address: string
  /**
   * Editing a connected mailbox rather than connecting one: the address is its
   * identity and stays fixed, and an empty password keeps the stored one.
   */
  edit?: boolean
  error: string | null
  imapHost: string
  imapPort: string
  imapSecurity: MailboxTransportSecurity | ''
  label: string
  onAddressChange: (value: string) => void
  onBack: () => void
  onConnect: (event: FormEvent<HTMLFormElement>) => void
  onImapHostChange: (value: string) => void
  onImapPortChange: (value: string) => void
  onImapSecurityChange: (value: MailboxTransportSecurity | '') => void
  onLabelChange: (value: string) => void
  onPasswordChange: (value: string) => void
  onSmtpHostChange: (value: string) => void
  onSmtpPortChange: (value: string) => void
  onSmtpSecurityChange: (value: MailboxTransportSecurity | '') => void
  onUsernameChange: (value: string) => void
  password: string
  pending: boolean
  scope: MailboxConnectionScope
  smtpHost: string
  smtpPort: string
  smtpSecurity: MailboxTransportSecurity | ''
  teamId: string
  username: string
}

type ServerSettingsProps = {
  direction: 'Incoming' | 'Outgoing'
  host: string
  onHostChange: (value: string) => void
  onPortChange: (value: string) => void
  onSecurityChange: (value: MailboxTransportSecurity | '') => void
  port: string
  security: MailboxTransportSecurity | ''
}

const ServerSettings = ({
  direction,
  host,
  onHostChange,
  onPortChange,
  onSecurityChange,
  port,
  security,
}: ServerSettingsProps) => {
  const { t } = useTranslation('mailConnections')
  const incoming = direction === 'Incoming'
  return (
  <div className="grid gap-3 sm:grid-cols-3">
    <label className="grid gap-1 text-sm sm:col-span-1">
      <span className="text-[color:var(--tx2)]">{t(incoming ? 'setup.incoming' : 'setup.outgoing')} {t('setup.mailServer').toLowerCase()}</span>
      <input
        className="admin-input"
        onChange={(event) => onHostChange(event.target.value)}
        placeholder={`${incoming ? 'imap' : 'smtp'}.example.com`}
        value={host}
      />
    </label>
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)">{t('setup.port')}</span>
      <input
        className="admin-input"
        inputMode="numeric"
        onChange={(event) => onPortChange(event.target.value)}
        placeholder={t('setup.automatic')}
        value={port}
      />
    </label>
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)">{t('setup.security')}</span>
      <select
        className="admin-input"
        onChange={(event) => onSecurityChange(event.target.value as MailboxTransportSecurity | '')}
        value={security}
      >
        <option value="">{t('setup.automatic')}</option>
        <option value="tls">TLS</option>
        <option value="starttls">STARTTLS</option>
      </select>
    </label>
  </div>
  )
}

export const MailboxManualSettings = ({
  address,
  edit = false,
  error,
  imapHost,
  imapPort,
  imapSecurity,
  label,
  onAddressChange,
  onBack,
  onConnect,
  onImapHostChange,
  onImapPortChange,
  onImapSecurityChange,
  onLabelChange,
  onPasswordChange,
  onSmtpHostChange,
  onSmtpPortChange,
  onSmtpSecurityChange,
  onUsernameChange,
  password,
  pending,
  scope,
  smtpHost,
  smtpPort,
  smtpSecurity,
  teamId,
  username,
}: MailboxManualSettingsProps) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [fieldErrors, setFieldErrors] = useState<{ address?: string; password?: string }>({})
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const errors = edit ? {} : {
      ...(!isUsableEmailAddress(address) ? { address: t('setup.validEmail') } : {}),
      ...(!password ? { password: commonT('required') } : {}),
    }
    setFieldErrors(errors)
    if (!Object.keys(errors).length) onConnect(event)
  }
  return (
  <form className="grid gap-4" noValidate onSubmit={submit}>
    <div className="grid gap-1">
      <h3 className="text-lg font-semibold text-[color:var(--tx)]">{edit ? address : t('setup.manualTitle')}</h3>
      <p className="text-sm text-[color:var(--tx2)]">
        {edit ? t('edit.help') : t('setup.manualHelp')}
      </p>
    </div>
    {edit ? null : (
      <FormField error={fieldErrors.address} label={t('setup.email')} required>
        <Input
          autoCapitalize="none"
          autoComplete="email"
          onChange={(event) => {
            setFieldErrors((current) => ({ ...current, address: undefined }))
            onAddressChange(event.target.value)
          }}
          placeholder="name@company.com"
          required
          type="email"
          value={address}
        />
      </FormField>
    )}
    <MailboxConnectionIdentityFields
      label={label}
      onLabelChange={onLabelChange}
      scope={scope}
    />
    <ServerSettings
      direction="Incoming"
      host={imapHost}
      onHostChange={onImapHostChange}
      onPortChange={onImapPortChange}
      onSecurityChange={onImapSecurityChange}
      port={imapPort}
      security={imapSecurity}
    />
    <ServerSettings
      direction="Outgoing"
      host={smtpHost}
      onHostChange={onSmtpHostChange}
      onPortChange={onSmtpPortChange}
      onSecurityChange={onSmtpSecurityChange}
      port={smtpPort}
      security={smtpSecurity}
    />
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)">{t('setup.username')}</span>
      <input
        autoComplete="username"
        className="admin-input"
        onChange={(event) => onUsernameChange(event.target.value)}
        placeholder={t('setup.usualEmail')}
        value={username}
      />
    </label>
    <FormField error={fieldErrors.password} label={t('setup.password')} required={!edit}>
      <Input
        autoComplete={edit ? 'new-password' : 'current-password'}
        onChange={(event) => {
          setFieldErrors((current) => ({ ...current, password: undefined }))
          onPasswordChange(event.target.value)
        }}
        placeholder={edit ? t('edit.passwordKeep') : undefined}
        required={!edit}
        type="password"
        value={password}
      />
    </FormField>
    <SwitchRow checked disabled label={t('setup.sameCredentials')} onChange={() => undefined} />
    <p className="text-xs text-[color:var(--tx3)]">
      {t('setup.encryptedConnectionOnly')}
    </p>
    <FormError>{error}</FormError>
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={pending || (scope === 'team' && !teamId)} type="submit">
        {edit ? commonT(pending ? 'saving' : 'save') : pending ? t('setup.connecting') : t('setup.connect')}
      </button>
      <button className="admin-button admin-button-secondary" onClick={onBack} type="button">
        {edit ? commonT('cancel') : t('setup.back')}
      </button>
    </div>
  </form>
  )
}

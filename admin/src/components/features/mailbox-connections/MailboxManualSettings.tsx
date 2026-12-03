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
  /** Why some fields below cannot be changed by this person; shown under them. */
  lockNote?: string | null
  /** The mail servers, their ports and transport stay as they are. */
  lockServers?: boolean
  /** The username stays as it is. */
  lockUsername?: boolean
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
  /** Connecting: an empty port or transport means "work it out". An edit always states both. */
  automatic: boolean
  direction: 'Incoming' | 'Outgoing'
  /** This person may not change where the mailbox signs in: server, port and transport stay. */
  disabled: boolean
  host: string
  onHostChange: (value: string) => void
  onPortChange: (value: string) => void
  onSecurityChange: (value: MailboxTransportSecurity | '') => void
  port: string
  security: MailboxTransportSecurity | ''
}

const ServerSettings = ({
  automatic,
  direction,
  disabled,
  host,
  onHostChange,
  onPortChange,
  onSecurityChange,
  port,
  security,
}: ServerSettingsProps) => {
  const { t } = useTranslation('mailConnections')
  const incoming = direction === 'Incoming'
  // The form holds two servers: each control's name says which one it belongs
  // to, for a screen reader and for a program filling the form by name.
  const leg = t(incoming ? 'setup.incoming' : 'setup.outgoing')
  return (
  <div className="grid gap-3 sm:grid-cols-3">
    <label className="grid gap-1 text-sm sm:col-span-1">
      <span className="text-[color:var(--tx2)]">{leg} {t('setup.mailServer').toLowerCase()}</span>
      <input
        className="admin-input"
        disabled={disabled}
        maxLength={253}
        onChange={(event) => onHostChange(event.target.value)}
        placeholder={`${incoming ? 'imap' : 'smtp'}.example.com`}
        value={host}
      />
    </label>
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)]">{t('setup.port')}</span>
      <input
        aria-label={`${leg}: ${t('setup.port')}`}
        className="admin-input"
        disabled={disabled}
        inputMode="numeric"
        onChange={(event) => onPortChange(event.target.value)}
        placeholder={automatic ? t('setup.automatic') : undefined}
        value={port}
      />
    </label>
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)]">{t('setup.security')}</span>
      <select
        aria-label={`${leg}: ${t('setup.security')}`}
        className="admin-input"
        disabled={disabled}
        onChange={(event) => onSecurityChange(event.target.value as MailboxTransportSecurity | '')}
        value={security}
      >
        {automatic ? <option value="">{t('setup.automatic')}</option> : null}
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
  lockNote = null,
  lockServers = false,
  lockUsername = false,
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
      automatic={!edit}
      direction="Incoming"
      host={imapHost}
      disabled={lockServers}
      onHostChange={onImapHostChange}
      onPortChange={onImapPortChange}
      onSecurityChange={onImapSecurityChange}
      port={imapPort}
      security={imapSecurity}
    />
    <ServerSettings
      automatic={!edit}
      direction="Outgoing"
      host={smtpHost}
      disabled={lockServers}
      onHostChange={onSmtpHostChange}
      onPortChange={onSmtpPortChange}
      onSecurityChange={onSmtpSecurityChange}
      port={smtpPort}
      security={smtpSecurity}
    />
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)]">{t('setup.username')}</span>
      <input
        autoComplete="username"
        className="admin-input"
        disabled={lockUsername}
        maxLength={320}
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
    {lockNote ? <p className="text-xs text-[color:var(--tx3)]" data-testid="mailbox-edit-lock">{lockNote}</p> : null}
    {/* A statement about a new connection; on an edit it is a switch that changes nothing. */}
    {edit ? null : <SwitchRow checked disabled label={t('setup.sameCredentials')} onChange={() => undefined} />}
    <p className="text-xs text-[color:var(--tx3)]">
      {t(edit ? 'edit.encryptedOnly' : 'setup.encryptedConnectionOnly')}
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

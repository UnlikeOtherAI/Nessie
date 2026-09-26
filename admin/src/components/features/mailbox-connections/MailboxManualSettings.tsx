import { useTranslation } from 'react-i18next'
import type { FormEvent } from 'react'

import type {
  MailboxConnectionScope,
  MailboxTransportSecurity,
  TeamRecord,
} from '../../../lib/api-client'
import { FormError } from '../../shared/FormActions'
import { MailboxConnectionIdentityFields } from './MailboxConnectionIdentityFields'

type MailboxManualSettingsProps = {
  address: string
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
  onTeamChange: (value: string) => void
  onUsernameChange: (value: string) => void
  password: string
  pending: boolean
  scope: MailboxConnectionScope
  smtpHost: string
  smtpPort: string
  smtpSecurity: MailboxTransportSecurity | ''
  teamId: string
  teams: TeamRecord[]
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
  onTeamChange,
  onUsernameChange,
  password,
  pending,
  scope,
  smtpHost,
  smtpPort,
  smtpSecurity,
  teamId,
  teams,
  username,
}: MailboxManualSettingsProps) => {
  const { t } = useTranslation('mailConnections')
  return (
  <form className="grid gap-4" onSubmit={onConnect}>
    <div className="grid gap-1">
      <h3 className="text-lg font-semibold text-[color:var(--tx)]">{t('setup.manualTitle')}</h3>
      <p className="text-sm text-[color:var(--tx2)]">
        {t('setup.manualHelp')}
      </p>
    </div>
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)">{t('setup.email')}</span>
      <input
        autoCapitalize="none"
        autoComplete="email"
        className="admin-input"
        onChange={(event) => onAddressChange(event.target.value)}
        placeholder="name@company.com"
        required
        type="email"
        value={address}
      />
    </label>
    <MailboxConnectionIdentityFields
      label={label}
      onLabelChange={onLabelChange}
      onTeamChange={onTeamChange}
      scope={scope}
      teamId={teamId}
      teams={teams}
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
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)">{t('setup.password')}</span>
      <input
        autoComplete="current-password"
        className="admin-input"
        onChange={(event) => onPasswordChange(event.target.value)}
        required
        type="password"
        value={password}
      />
    </label>
    <label className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
      <input checked readOnly type="checkbox" />
      {t('setup.sameCredentials')}
    </label>
    <p className="text-xs text-[color:var(--tx3)]">
      {t('setup.encryptedConnectionOnly')}
    </p>
    <FormError>{error}</FormError>
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary" disabled={pending} type="submit">
        {pending ? t('setup.connecting') : t('setup.connect')}
      </button>
      <button className="admin-button admin-button-secondary" onClick={onBack} type="button">
        {t('setup.back')}
      </button>
    </div>
  </form>
  )
}

import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { MailboxConnectionScope, MailboxTransportSecurity } from '../../../lib/api-client'
import { Button } from '../../primitives/Button'
import { FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { SwitchRow } from '../../shared/SwitchRow'
import { MailboxConnectionIdentityFields } from './MailboxConnectionIdentityFields'
import { isUsableEmailAddress } from './mailbox-onboarding'

export type MailboxManualValues = {
  imapHost: string
  imapPort: string
  imapSecurity: MailboxTransportSecurity | ''
  label: string
  password: string
  smtpHost: string
  smtpPort: string
  smtpSecurity: MailboxTransportSecurity | ''
  username: string
}

type MailboxManualSettingsProps = {
  address: string
  /** Editing a connected mailbox: address stays fixed, empty password keeps stored one. */
  edit?: boolean
  error: string | null
  lockNote?: string | null
  lockServers?: boolean
  lockUsername?: boolean
  onAddressChange?: (value: string) => void
  onBack: () => void
  onChange: <K extends keyof MailboxManualValues>(key: K, value: MailboxManualValues[K]) => void
  onConnect: (event: FormEvent<HTMLFormElement>) => void
  pending: boolean
  scope: MailboxConnectionScope
  teamId: string
  values: MailboxManualValues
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
}: {
  automatic: boolean
  direction: 'Incoming' | 'Outgoing'
  disabled: boolean
  host: string
  onHostChange: (value: string) => void
  onPortChange: (value: string) => void
  onSecurityChange: (value: MailboxTransportSecurity | '') => void
  port: string
  security: MailboxTransportSecurity | ''
}) => {
  const { t } = useTranslation('mailConnections')
  const incoming = direction === 'Incoming'
  const leg = t(incoming ? 'setup.incoming' : 'setup.outgoing')
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1 text-sm sm:col-span-1">
        <span className="text-[color:var(--tx2)]">{leg} {t('setup.mailServer').toLowerCase()}</span>
        <input className="admin-input" disabled={disabled} maxLength={253}
          onChange={(event) => onHostChange(event.target.value)}
          placeholder={`${incoming ? 'imap' : 'smtp'}.example.com`} value={host} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-[color:var(--tx2)]">{t('setup.port')}</span>
        <input aria-label={`${leg}: ${t('setup.port')}`} className="admin-input" disabled={disabled} inputMode="numeric"
          onChange={(event) => onPortChange(event.target.value)} placeholder={automatic ? t('setup.automatic') : undefined}
          value={port} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-[color:var(--tx2)]">{t('setup.security')}</span>
        <select aria-label={`${leg}: ${t('setup.security')}`} className="admin-input" disabled={disabled}
          onChange={(event) => onSecurityChange(event.target.value as MailboxTransportSecurity | '')} value={security}>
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
  lockNote = null,
  lockServers = false,
  lockUsername = false,
  onAddressChange,
  onBack,
  onChange,
  onConnect,
  pending,
  scope,
  teamId,
  values,
}: MailboxManualSettingsProps) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [fieldErrors, setFieldErrors] = useState<{ address?: string; password?: string }>({})
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const errors = edit ? {} : {
      ...(!isUsableEmailAddress(address) ? { address: t('setup.validEmail') } : {}),
      ...(!values.password ? { password: commonT('required') } : {}),
    }
    setFieldErrors(errors)
    if (!Object.keys(errors).length) onConnect(event)
  }
  return (
    <form className="grid gap-4" noValidate onSubmit={submit}>
      <div className="grid gap-1">
        <h3 className="text-lg font-semibold text-[color:var(--tx)]">{edit ? address : t('setup.manualTitle')}</h3>
        <p className="text-sm text-[color:var(--tx2)]">{edit ? t('edit.help') : t('setup.manualHelp')}</p>
      </div>
      {edit ? null : (
        <FormField error={fieldErrors.address} label={t('setup.email')} required>
          <Input autoCapitalize="none" autoComplete="email"
            onChange={(event) => {
              setFieldErrors((current) => ({ ...current, address: undefined }))
              onAddressChange?.(event.target.value)
            }}
            placeholder="name@company.com" required type="email" value={address} />
        </FormField>
      )}
      <MailboxConnectionIdentityFields label={values.label} onLabelChange={(v) => onChange('label', v)} scope={scope} />
      <ServerSettings automatic={!edit} direction="Incoming" disabled={lockServers} host={values.imapHost}
        onHostChange={(v) => onChange('imapHost', v)} onPortChange={(v) => onChange('imapPort', v)}
        onSecurityChange={(v) => onChange('imapSecurity', v)} port={values.imapPort} security={values.imapSecurity} />
      <ServerSettings automatic={!edit} direction="Outgoing" disabled={lockServers} host={values.smtpHost}
        onHostChange={(v) => onChange('smtpHost', v)} onPortChange={(v) => onChange('smtpPort', v)}
        onSecurityChange={(v) => onChange('smtpSecurity', v)} port={values.smtpPort} security={values.smtpSecurity} />
      <label className="grid gap-1 text-sm">
        <span className="text-[color:var(--tx2)]">{t('setup.username')}</span>
        <input autoComplete="username" className="admin-input" disabled={lockUsername} maxLength={320}
          onChange={(event) => onChange('username', event.target.value)} placeholder={t('setup.usualEmail')}
          value={values.username} />
      </label>
      <FormField error={fieldErrors.password} label={t('setup.password')} required={!edit}>
        <Input autoComplete={edit ? 'new-password' : 'current-password'}
          onChange={(event) => {
            setFieldErrors((current) => ({ ...current, password: undefined }))
            onChange('password', event.target.value)
          }}
          placeholder={edit ? t('edit.passwordKeep') : undefined} required={!edit} type="password" value={values.password} />
      </FormField>
      {lockNote ? <p className="text-xs text-[color:var(--tx3)]" data-testid="mailbox-edit-lock">{lockNote}</p> : null}
      {edit ? null : <SwitchRow checked disabled label={t('setup.sameCredentials')} onChange={() => undefined} />}
      <p className="text-xs text-[color:var(--tx3)]">{t(edit ? 'edit.encryptedOnly' : 'setup.encryptedConnectionOnly')}</p>
      <FormError>{error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || (scope === 'team' && !teamId)} type="submit" variant="primary">
          {edit ? commonT(pending ? 'saving' : 'save') : pending ? t('setup.connecting') : t('setup.connect')}
        </Button>
        <Button onClick={onBack}>{edit ? commonT('cancel') : t('setup.back')}</Button>
      </div>
    </form>
  )
}

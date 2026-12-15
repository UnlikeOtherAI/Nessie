import { useTranslation } from 'react-i18next'
import { useState, type FormEvent, type RefObject } from 'react'

import type { MailboxDiscoveryResult } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'
import { BrandGlyph } from '../brand-marks'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import {
  isHighConfidenceDiscovery,
  isUsableEmailAddress,
  providerIcon,
} from './mailbox-onboarding'
import { MailboxTechnicalDetails } from './MailboxTechnicalDetails'

type MailboxAddressStartProps = {
  address: string
  discovery: MailboxDiscoveryResult | null
  emailInput: RefObject<HTMLInputElement | null>
  error: string | null
  helpOpen: boolean
  isDiscovering: boolean
  /** Guidance a provider row offers. Never a failure — it is not styled as one. */
  notice: string | null
  onAddressChange: (value: string) => void
  onCancel: () => void
  onContinue: (event: FormEvent<HTMLFormElement>) => void
  onHelp: () => void
  onICloud: () => void
  onOtherProvider: () => void
  onProvider: (provider: 'google' | 'microsoft') => void
  pending: boolean
  /**
   * Providers this deployment can actually finish a connect for. `undefined`
   * while the answer is still loading: the rows stay enabled rather than
   * flickering to unavailable and back.
   */
  providerAvailability: Partial<Record<'google' | 'microsoft', boolean>>
  technicalDetails: string[]
}

/**
 * `unavailable` is a deployment fact, not a transient state, so the row says
 * so in place instead of disappearing: a person who expected Google here needs
 * to learn that this server has not been given the credentials for it.
 */
const ProviderRow = ({
  icon,
  label,
  onClick,
  pending = false,
  unavailable = false,
}: {
  icon: string
  label: string
  onClick: () => void
  pending?: boolean
  unavailable?: boolean
}) => {
  const { t } = useTranslation('mailConnections')
  const glyph = providerIcon(icon)
  return (
  <button
    className={[
      'flex w-full items-center gap-3 border-b border-[color:var(--sep)] px-1 py-3 text-left',
      'last:border-b-0',
      unavailable ? 'cursor-not-allowed opacity-60' : '',
    ].join(' ')}
    disabled={unavailable || pending}
    onClick={onClick}
    type="button"
  >
    <span
      aria-hidden="true"
      className={[
        'flex h-7 w-7 shrink-0 items-center justify-center rounded border',
        'border-[color:var(--sep)] text-base text-[color:var(--tx2)]',
      ].join(' ')}
    >
      {glyph.kind === 'brand'
        ? <BrandGlyph className="h-4 w-4" name={glyph.iconName} />
        : <Icon name="mail" size="md" />}
    </span>
    <span className="font-medium text-[color:var(--tx)]">{label}</span>
    {unavailable ? (
      <span className="ml-auto text-xs text-[color:var(--tx3)]">{t('setup.notConfigured')}</span>
    ) : null}
  </button>
  )
}

export const MailboxAddressStart = ({
  address,
  discovery,
  emailInput,
  error,
  helpOpen,
  isDiscovering,
  notice,
  onAddressChange,
  onCancel,
  onContinue,
  onHelp,
  onICloud,
  onOtherProvider,
  onProvider,
  pending,
  providerAvailability,
  technicalDetails,
}: MailboxAddressStartProps) => {
  const { t } = useTranslation('mailConnections')
  const [addressError, setAddressError] = useState('')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isUsableEmailAddress(address)) {
      setAddressError(t('setup.validEmail'))
      return
    }
    setAddressError('')
    onContinue(event)
  }
  return (
  <form className="grid gap-5" noValidate onSubmit={submit}>
    <p className="text-center text-sm text-[color:var(--tx2)]">{t('setup.emailPrompt')}</p>

    <FormField error={addressError} label={t('setup.email')} required>
      <Input
        autoCapitalize="none"
        autoComplete="email"
        className="text-base"
        inputMode="email"
        onChange={(event) => { setAddressError(''); onAddressChange(event.target.value) }}
        placeholder="name@company.com"
        ref={emailInput}
        type="email"
        required
        value={address}
      />
    </FormField>
    <div className="grid gap-2">
      {discovery && isHighConfidenceDiscovery(discovery) ? (
        <p className="text-sm text-[color:var(--tx2)]">{t('setup.providerDetected', { provider: discovery.ui.providerName })}</p>
      ) : isDiscovering ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('setup.lookingUp')}</p>
      ) : null}
    </div>

    <div className="flex justify-end">
      <button
        className="admin-button admin-button-primary"
        disabled={pending}
        type="submit"
      >
        {pending ? t('setup.finding') : t('setup.continue')}
      </button>
    </div>

    <div aria-hidden="true" className="flex items-center gap-3 text-xs text-[color:var(--tx3)]">
      <span className="h-px flex-1 bg-[color:var(--sep)]" />
      <span>{t('setup.or')}</span>
      <span className="h-px flex-1 bg-[color:var(--sep)]" />
    </div>

    <div>
      <p className="mb-1 text-sm text-[color:var(--tx2)]">{t('setup.chooseProvider')}</p>
      <ProviderRow
        icon="google"
        label="Google"
        onClick={() => onProvider('google')}
        pending={pending}
        unavailable={providerAvailability.google === false}
      />
      <ProviderRow
        icon="microsoft"
        label="Microsoft"
        onClick={() => onProvider('microsoft')}
        unavailable={providerAvailability.microsoft === false}
      />
      <ProviderRow icon="icloud" label="iCloud" onClick={onICloud} />
      <ProviderRow icon="generic" label={t('setup.otherProvider')} onClick={onOtherProvider} />
    </div>

    {helpOpen ? (
      <p className="text-sm text-[color:var(--tx2)]">
        {t('setup.helpText')}
      </p>
    ) : null}
    {notice ? (
      <p aria-live="polite" className="text-sm text-[color:var(--tx2)]">{notice}</p>
    ) : null}
    {error ? (
      <div className="grid gap-1">
        <p className="text-sm text-[color:var(--danger-text)]">{error}</p>
        <MailboxTechnicalDetails lines={technicalDetails} />
      </div>
    ) : null}
    <div className="flex items-center justify-between gap-3">
      <button className="text-sm text-[color:var(--tx2)] underline" onClick={onHelp} type="button">
        {t('setup.help')}
      </button>
      <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">
        {t('setup.cancel')}
      </button>
    </div>
  </form>
  )
}

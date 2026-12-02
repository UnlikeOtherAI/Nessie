import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FormEvent } from 'react'

import type {
  MailboxConnectionScope,
  MailboxDiscoveryResult,
} from '../../../lib/api-client'
import { FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import {
  commsOAuthProvider,
  connectorMethodLabel,
  appPasswordAccountName,
  appPasswordPageUrl,
  hasTrustedMailboxConfiguration,
  unavailableAuthenticationMessage,
  type MailboxOnboardingStep,
} from './mailbox-onboarding'
import { MailboxConnectionIdentityFields } from './MailboxConnectionIdentityFields'
import { MailboxTechnicalDetails } from './MailboxTechnicalDetails'

type MailboxDiscoveryResolutionProps = {
  address: string
  error: string | null
  googleAppPassword?: boolean
  label: string
  onBack: () => void
  onClose: () => void
  onConfirmProvider: () => void
  onConnect: (event: FormEvent<HTMLFormElement>) => void
  /** A Clients-only address of the person's own is being taken as their private mailbox. */
  adopting: boolean
  onAdopt: () => void
  onExisting: () => void
  onLabelChange: (value: string) => void
  onManual: () => void
  onPasswordChange: (value: string) => void
  password: string
  pending: boolean
  result: MailboxDiscoveryResult | null
  scope: MailboxConnectionScope
  screen: MailboxOnboardingStep
  teamId: string
  technicalDetails: string[]
}

/** One failure, one plain sentence, and the raw evidence folded away under it. */
const ResolutionError = ({
  error,
  technicalDetails,
}: {
  error: string | null
  technicalDetails: string[]
}) => {
  if (!error) return null
  return (
    <div className="grid gap-1">
      <FormError>{error}</FormError>
      <MailboxTechnicalDetails lines={technicalDetails} />
    </div>
  )
}

const AppPasswordGuidance = ({ result }: { result: MailboxDiscoveryResult }) => {
  const { t } = useTranslation('mailConnections')
  const account = appPasswordAccountName(result)
  const url = appPasswordPageUrl(result)
  return (
    <p className="text-sm text-[color:var(--tx2)]">
      {t('setup.appPasswordGuidance', { account })}
      {url ? (
        <>
          {' '}
          <a
            className="text-[color:var(--lnk)] underline"
            href={url}
            rel="noreferrer noopener"
            target="_blank"
          >
            {t('setup.openAccount', { account })}
          </a>
        </>
      ) : null}
    </p>
  )
}

export const MailboxDiscoveryResolution = ({
  address,
  adopting,
  error,
  googleAppPassword = false,
  label,
  onBack,
  onClose,
  onConfirmProvider,
  onAdopt,
  onConnect,
  onExisting,
  onLabelChange,
  onManual,
  onPasswordChange,
  password,
  pending,
  result,
  scope,
  screen,
  teamId,
  technicalDetails,
}: MailboxDiscoveryResolutionProps) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [passwordError, setPasswordError] = useState('')
  if (screen === 'existing') {
    // Their own address, connected for Clients only: it becomes their private mailbox here, with
    // nothing to type. Any other existing account is opened.
    const adoptable = result?.existingConnection?.adoptable === true
    return (
      <div className="grid gap-5 text-center">
        <p className="text-[color:var(--tx)]">{t(adoptable ? 'setup.adoptLead' : 'setup.existing')}</p>
        {/* A private account is already its owner's assistant's to work in; nothing more needs connecting. */}
        {adoptable ? <p className="text-sm text-[color:var(--tx2)]">{t('setup.adoptHelp')}</p>
          : scope === 'user'
            ? <p className="text-sm text-[color:var(--tx2)]">{t('setup.existingAssistant')}</p> : null}
        {adoptable ? <FormError>{error}</FormError> : null}
        <div className="flex justify-center gap-2">
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('setup.cancel')}
          </button>
          {adoptable ? (
            <button className="admin-button admin-button-primary" data-testid="mailbox-adopt" disabled={adopting}
              onClick={onAdopt} type="button">
              {t('setup.adoptAction')}
            </button>
          ) : (
            <button className="admin-button admin-button-primary" onClick={onExisting} type="button">
              {t('setup.openExisting')}
            </button>
          )}
        </div>
      </div>
    )
  }
  if (!result) return null

  if (screen === 'confirmation') {
    const provider = commsOAuthProvider(result, scope)
    return (
      <div className="grid gap-5">
        <div className="grid gap-1">
          <h3 className="text-lg font-semibold text-[color:var(--tx)]">
            {t('setup.foundServices', { domain: result.domain })}
          </h3>
          <p className="text-sm text-[color:var(--tx2)]">{t('setup.chooseConnection')}</p>
        </div>
        <button
          className="border-b border-[color:var(--sep)] pb-4 text-left"
          onClick={onConfirmProvider}
          type="button"
        >
          <span className="block font-medium text-[color:var(--tx)]">{result.ui.providerName}</span>
          <span className="text-sm text-[color:var(--tx2)]">
            {provider
              ? t('setup.signInSecurely', { provider: result.ui.providerName })
              : connectorMethodLabel(result.preferredConnector.type, (key) => t(key))}
          </span>
        </button>
        <button className="text-left" onClick={onManual} type="button">
          <span className="block font-medium text-[color:var(--tx)]">{t('setup.differentSettings')}</span>
          <span className="text-sm text-[color:var(--tx2)]">{t('setup.secureServerSettings')}</span>
        </button>
        <ResolutionError error={error} technicalDetails={technicalDetails} />
        <button
          className="admin-button admin-button-secondary justify-self-start"
          onClick={onBack}
          type="button"
        >
          {t('setup.back')}
        </button>
      </div>
    )
  }

  if (screen === 'shared-credential') {
    return (
      <div className="grid gap-5">
        <div className="grid gap-1">
          <h3 className="text-lg font-semibold text-[color:var(--tx)]">
            {t('setup.emailSignInUnavailable')}
          </h3>
          <p className="text-sm text-[color:var(--tx2)]">
            {unavailableAuthenticationMessage(result, (key, options) => t(key, options))}
          </p>
        </div>
        <div className="flex gap-2">
          <button className="admin-button admin-button-primary" onClick={onManual} type="button">
            {t('setup.advancedSettings')}
          </button>
          <button className="admin-button admin-button-secondary" onClick={onBack} type="button">
            {t('setup.back')}
          </button>
        </div>
      </div>
    )
  }

  if (screen !== 'password') return null
  const appPassword = googleAppPassword || result.authentication.strategy === 'app_password'
  /**
   * The password screen no longer requires a discovered configuration. When we
   * have one it is sent and the connect is a single exact attempt; when we do
   * not, this same screen asks for the password anyway and the server finds the
   * endpoints with it. That is the whole point of starting here: a domain we
   * have never seen is not a reason to open a ten-field form before anybody has
   * even tried to log in.
   */
  const trusted = hasTrustedMailboxConfiguration(result)
  return (
    <form className="grid gap-5" noValidate onSubmit={(event) => {
      event.preventDefault()
      const nextError = password ? '' : commonT('required')
      setPasswordError(nextError)
      if (!nextError) onConnect(event)
    }}>
      <div className="grid gap-1">
        <h3 className="text-lg font-semibold text-[color:var(--tx)]">
          {appPassword
            ? t('setup.appSpecificPassword')
            : trusted ? t('setup.signInProvider', { provider: result.ui.providerName }) : t('setup.enterPassword')}
        </h3>
        <p className="text-sm text-[color:var(--tx2)]">{address}</p>
        {appPassword ? <AppPasswordGuidance result={result} /> : null}
        {!trusted && !appPassword ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('setup.settingsFound')}
          </p>
        ) : null}
      </div>
      <MailboxConnectionIdentityFields
        label={label}
        onLabelChange={onLabelChange}
        scope={scope}
      />
      <FormField error={passwordError} label={t('setup.password')} required>
        <Input
          autoComplete="current-password"
          onChange={(event) => { setPasswordError(''); onPasswordChange(event.target.value) }}
          required
          type="password"
          value={password}
        />
      </FormField>
      <ResolutionError error={error} technicalDetails={technicalDetails} />
      <div className="flex flex-wrap gap-2">
        <button
          className="admin-button admin-button-primary"
          disabled={pending || (scope === 'team' && !teamId)}
          type="submit"
        >
          {pending ? t('setup.connecting') : t('setup.connect')}
        </button>
        <button className="admin-button admin-button-secondary" onClick={onManual} type="button">
          {t('setup.advancedSettings')}
        </button>
        <button className="admin-button admin-button-secondary" onClick={onBack} type="button">
          {t('setup.back')}
        </button>
      </div>
    </form>
  )
}

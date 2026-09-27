import { useTranslation } from 'react-i18next'
import type { FormEvent } from 'react'

import type {
  MailboxConnectionScope,
  MailboxDiscoveryResult,
  TeamRecord,
} from '../../../lib/api-client'
import { FormError } from '../../shared/FormActions'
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
  label: string
  onBack: () => void
  onClose: () => void
  onConfirmProvider: () => void
  onConnect: (event: FormEvent<HTMLFormElement>) => void
  onExisting: () => void
  onLabelChange: (value: string) => void
  onManual: () => void
  onPasswordChange: (value: string) => void
  onTeamChange: (value: string) => void
  password: string
  pending: boolean
  result: MailboxDiscoveryResult | null
  scope: MailboxConnectionScope
  screen: MailboxOnboardingStep
  teamId: string
  teams: TeamRecord[]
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
  error,
  label,
  onBack,
  onClose,
  onConfirmProvider,
  onConnect,
  onExisting,
  onLabelChange,
  onManual,
  onPasswordChange,
  onTeamChange,
  password,
  pending,
  result,
  scope,
  screen,
  teamId,
  teams,
  technicalDetails,
}: MailboxDiscoveryResolutionProps) => {
  const { t } = useTranslation('mailConnections')
  if (screen === 'existing') {
    return (
      <div className="grid gap-5 text-center">
        <p className="text-[color:var(--tx)]">{t('setup.existing')}</p>
        <div className="flex justify-center gap-2">
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('setup.cancel')}
          </button>
          <button className="admin-button admin-button-primary" onClick={onExisting} type="button">
            {t('setup.openExisting')}
          </button>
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
  const appPassword = result.authentication.strategy === 'app_password'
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
    <form className="grid gap-5" onSubmit={onConnect}>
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
        onTeamChange={onTeamChange}
        scope={scope}
        teamId={teamId}
        teams={teams}
      />
      <label className="grid gap-1 text-sm">
        <span className="text-[color:var(--tx2)]">{t('setup.password')}</span>
        <input
          autoComplete="current-password"
          className="admin-input"
          onChange={(event) => onPasswordChange(event.target.value)}
          required
          type="password"
          value={password}
        />
      </label>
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

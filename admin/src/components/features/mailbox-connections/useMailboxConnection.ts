import { buildMailboxConnectPayload, createFormValues, type FormValues } from './mailbox-connect-input'
import { openExternalAuthorizationUrl } from '../../../lib/open-external-url'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'

import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

import type {
  MailboxConnectionDiagnosis,
  MailboxConnectionRecord,
  MailboxConnectionScope,
  MailboxDiscoveryResult,
} from '../../../lib/api-client'
import { connectionAnchorId } from '../../../lib/connection-anchor'
import { useCommsProviders, useStartCommsConnection } from '../../../facades/connections/hooks'
import { useConnectMailbox, useDiscoverMailbox } from '../../../facades/mailbox-connections/hooks'
import {
  commsOAuthProvider,
  failingLeg,
  hasTrustedMailboxConfiguration,
  isUsableEmailAddress,
  mailboxConnectFailureMessage,
  mailboxConnectionDiagnosis,
  mailboxErrorCode,
  mailboxErrorMessage,
  mailboxTechnicalDetails,
  nextMailboxOnboardingStep,
  nextStepAfterConnectFailure,
  shouldDiscoverMailbox,
  type MailboxLeg,
  type MailboxOnboardingStep,
} from './mailbox-onboarding'

export type MailboxConnectionFormProps = {
  scope: MailboxConnectionScope
  /** Explicit administrative scope; ordinary team doorways use the authenticated team. */
  teamId?: string
  /**
   * The stored connection, before the dialog closes — so a flow that continues
   * past connecting (Email addresses' next steps) knows the close that follows
   * is a success, not a cancel.
   */
  onConnected?: (connection: MailboxConnectionRecord) => void
  /** Opens straight onto the address step, for a flow chosen in another dialog. */
  initialProvider?: 'icloud'
  startOpen?: boolean
  /** Every way the dialog closes: cancel, connected, or handed to Google. */
  onClose?: () => void
}

type DiscoveryCacheEntry = {
  key: string
  result: MailboxDiscoveryResult
}

type DiscoveryInFlight = {
  key: string
  promise: Promise<MailboxDiscoveryResult | null>
}

const discoveryKey = (input: {
  address: string
  scope: MailboxConnectionScope
  teamId?: string
}): string => [input.address, input.scope, input.teamId ?? ''].join('|')

/**
 * One address-first entry point, parameterised by connection scope. Discovery
 * decides where credentials may go; this component never promotes an inferred
 * host to a password form on its own.
 */
export const useMailboxConnection = ({
  scope, teamId: namedTeamId, onConnected, onClose, initialProvider, startOpen = false,
}: MailboxConnectionFormProps) => {
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const { t } = useTranslation('mailConnections')
  const connect = useConnectMailbox()
  const { mutateAsync: discoverMailbox } = useDiscoverMailbox()
  const startComms = useStartCommsConnection()
  const commsProviders = useCommsProviders()
  const [open, setOpenState] = useState(startOpen)
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next)
    if (!next) onClose?.()
  }, [onClose])
  const [form, setForm] = useState<FormValues>(() => createFormValues(namedTeamId))
  const [screen, setScreen] = useState<MailboxOnboardingStep>('start')
  const [discovery, setDiscovery] = useState<MailboxDiscoveryResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(() => initialProvider === 'icloud' ? t('setup.icloudNotice') : null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [isDiscovering, setIsDiscovering] = useState(false)
  const [isSubmittingDiscovery, setIsSubmittingDiscovery] = useState(false)
  /** The server's last per-leg verdict; it decides which screen comes next. */
  const [diagnosis, setDiagnosis] = useState<MailboxConnectionDiagnosis | null>(null)
  const activeDiscoveryKey = useRef('')
  const discovered = useRef<DiscoveryCacheEntry | null>(null)
  const inFlightDiscovery = useRef<DiscoveryInFlight | null>(null)
  const emailInput = useRef<HTMLInputElement>(null)

  // Absent while the read is in flight or has failed, which leaves the rows
  // enabled: a provider is only declared unavailable on the server's word.
  const providerAvailability: Partial<Record<'google' | 'microsoft', boolean>> = {}
  for (const entry of commsProviders.data?.providers ?? []) {
    if (entry.provider === 'google' || entry.provider === 'microsoft') {
      providerAvailability[entry.provider] = entry.available
    }
  }

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]): void =>
    setForm((current) => ({ ...current, [key]: value }))

  /** A message and the code behind it are one thing: never half cleared. */
  const clearError = useCallback(() => {
    setError(null)
    setErrorCode(null)
  }, [])

  /** Guidance survives typing but not a move to another screen. */
  const clearFeedback = useCallback(() => {
    clearError()
    setNotice(null)
  }, [clearError])

  const failWith = useCallback((cause: unknown, fallback: string) => {
    setNotice(null)
    setErrorCode(mailboxErrorCode(cause))
    setError(mailboxErrorMessage(cause, fallback, (key) => t(key)))
  }, [t])

  const reset = useCallback(() => {
    activeDiscoveryKey.current = ''
    discovered.current = null
    inFlightDiscovery.current = null
    setDiscovery(null)
    setError(null)
    setErrorCode(null)
    setNotice(null)
    setDiagnosis(null)
    setForm(createFormValues(namedTeamId))
    setHelpOpen(false)
    setIsDiscovering(false)
    setIsSubmittingDiscovery(false)
    setScreen('start')
  }, [namedTeamId])

  const close = useCallback(() => {
    setOpen(false)
    reset()
  }, [reset, setOpen])

  const discoverAddress = useCallback((address: string): Promise<MailboxDiscoveryResult | null> => {
    const teamId = scope === 'team' ? form.teamId || undefined : undefined
    const key = discoveryKey({ address, scope, teamId })
    activeDiscoveryKey.current = key

    if (discovered.current?.key === key) {
      setDiscovery(discovered.current.result)
      return Promise.resolve(discovered.current.result)
    }
    if (inFlightDiscovery.current?.key === key) return inFlightDiscovery.current.promise

    setIsDiscovering(true)
    const promise = discoverMailbox({
        email: address,
        scope,
        ...(teamId ? { teamId } : {}),
      })
      .then((result) => {
        discovered.current = { key, result }
        if (activeDiscoveryKey.current === key) setDiscovery(result)
        return result
      })
      .catch((cause: unknown) => {
        if (activeDiscoveryKey.current === key) {
          setDiscovery(null)
          failWith(cause, t('setup.discoveryFailed'))
        }
        return null
      })
      .finally(() => {
        if (activeDiscoveryKey.current === key) setIsDiscovering(false)
        if (inFlightDiscovery.current?.key === key) inFlightDiscovery.current = null
      })

    inFlightDiscovery.current = { key, promise }
    return promise
  }, [discoverMailbox, failWith, form.teamId, scope, t])

  useEffect(() => {
    if (!shouldDiscoverMailbox(screen)) {
      activeDiscoveryKey.current = ''
      setIsDiscovering(false)
      return undefined
    }
    const address = form.address.trim()
    const teamId = scope === 'team' ? form.teamId || undefined : undefined
    const key = discoveryKey({ address, scope, teamId })
    const addressChanged = activeDiscoveryKey.current !== key
    activeDiscoveryKey.current = key
    setIsDiscovering(inFlightDiscovery.current?.key === key)
    if (addressChanged) clearError()
    if (!isUsableEmailAddress(address)) {
      setDiscovery(null)
      return undefined
    }
    if (discovered.current?.key === key) {
      setDiscovery(discovered.current.result)
      return undefined
    }
    setDiscovery(null)

    const timer = window.setTimeout(() => {
      void discoverAddress(address)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [clearError, discoverAddress, form.address, form.teamId, scope, screen])

  /**
   * A hand-off that never left the browser must not leave the person on a
   * screen whose only action was that hand-off: the address screen is the one
   * place every route out of here is still reachable.
   */
  const beginOAuth = async (provider: 'google' | 'microsoft', loginHint?: string) => {
    if (provider === 'google') {
      setOpen(false)
      void navigate(settingsPath('/settings/google'))
      return
    }
    clearFeedback()
    try {
      const result = await startComms.mutateAsync({ provider, ...(loginHint ? { loginHint } : {}) })
      if (await openExternalAuthorizationUrl(result.authorizeUrl) === 'browser') window.location.assign(result.authorizeUrl)
    } catch (cause) {
      setScreen('start')
      failWith(cause, t('setup.connectionRetry'))
      window.requestAnimationFrame(() => emailInput.current?.focus({ preventScroll: true }))
    }
  }

  const continueWithDiscovery = async (result: MailboxDiscoveryResult, confirmed = false) => {
    if (result.existingConnection) {
      setScreen('existing')
      return
    }
    const oauthProvider = commsOAuthProvider(result, scope)
    if (oauthProvider && (!result.ui.requiresProviderConfirmation || confirmed)) {
      await beginOAuth(oauthProvider, form.address.trim())
      return
    }

    let next = nextMailboxOnboardingStep(result, scope)
    if (next === 'confirmation') {
      if (!confirmed) {
        setScreen('confirmation')
        return
      }
      next = scope === 'team' && result.authentication.strategy === 'oauth2'
        ? 'shared-credential'
        : result.ui.requiresAdvancedSettings
          ? 'shared-credential'
          : hasTrustedMailboxConfiguration(result)
            ? 'password'
            : result.authentication.strategy === 'oauth2'
              ? 'shared-credential'
              : 'manual'
    }
    if (next === 'existing') {
      setScreen('existing')
      return
    }
    setScreen(next)
  }

  const continueFromAddress = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const address = form.address.trim()
    if (!isUsableEmailAddress(address)) {
      setNotice(null)
      setErrorCode('INVALID_EMAIL_ADDRESS')
      setError(t('setup.validEmail'))
      return
    }
    clearFeedback()
    setIsSubmittingDiscovery(true)
    try {
      const result = await discoverAddress(address)
      if (!result) {
        setScreen('manual')
        return
      }
      await continueWithDiscovery(result)
    } finally {
      setIsSubmittingDiscovery(false)
    }
  }

  const connectMailbox = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (scope === 'team' && !form.teamId) return
    const from = screen
    clearFeedback()
    connect.mutate(buildMailboxConnectPayload({ form, screen: from, discovery, diagnosis, scope }), {
      onError: (cause: unknown) => {
        const detail = mailboxConnectionDiagnosis(cause)
        setDiagnosis(detail)
        // The diagnosis identifies which endpoint failed and is rendered on
        // the next step. Keep its structural detail while translating the
        // error sentence through the stable refusal code.
        if (detail) {
          setNotice(null)
          setErrorCode(mailboxErrorCode(cause))
          setError(mailboxConnectFailureMessage(cause, detail, t('setup.genericConnectError'), (key) => t(key)))
        } else {
          failWith(cause, t('setup.genericConnectError'))
        }
        const next = nextStepAfterConnectFailure(from, detail)
        if (next !== from) setScreen(next)
      },
      onSuccess: (connection) => {
        onConnected?.(connection)
        close()
      },
    })
  }

  const revealExisting = () => {
    const id = discovery?.existingConnection?.id
    close()
    if (id) {
      window.requestAnimationFrame(() => {
        document.getElementById(connectionAnchorId(id))?.scrollIntoView({ block: 'center' })
      })
    }
  }

  const showManual = () => {
    clearFeedback()
    setScreen('manual')
  }

  /**
   * Back always returns to the address, and returning discards the verdict that
   * put us past it — a stale diagnosis would otherwise route the next attempt
   * from the wrong rung of the ladder.
   */
  const returnToAddress = () => {
    setDiagnosis(null)
    returnToStart()
  }

  const returnToStart = () => {
    clearFeedback()
    setScreen('start')
  }


  const technicalDetails = mailboxTechnicalDetails({
    address: form.address.trim(),
    code: errorCode,
    result: discovery,
  })

  const legToFix: MailboxLeg | null = diagnosis ? failingLeg(diagnosis) : null

  return {
    beginOAuth, clearError, close, connect, connectMailbox, continueFromAddress,
    continueWithDiscovery, diagnosis, discovery, emailInput, error, form, helpOpen,
    isDiscovering, isSubmittingDiscovery, legToFix, notice, open, providerAvailability,
    returnToAddress, revealExisting, screen, set, setHelpOpen, setNotice, setOpen,
    showManual, t, technicalDetails
  }
}

import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

import type {
  MailboxConnectionDiagnosis,
  MailboxConnectionRecord,
  MailboxConnectionScope,
  MailboxDiscoveryResult,
  MailboxTransportSecurity,
} from '../../../lib/api-client'
import { useCommsProviders } from '../../../facades/connections/hooks'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useConnectMailbox, useDiscoverMailbox } from '../../../facades/mailbox-connections/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import {
  commsOAuthProvider,
  failingLeg,
  hasTrustedMailboxConfiguration,
  isKnownGmailAddress,
  isUsableEmailAddress,
  mailboxConnectFailureMessage,
  mailboxConnectionDiagnosis,
  mailboxErrorCode,
  mailboxErrorMessage,
  existingMailboxPath,
  mailboxTechnicalDetails,
  nextMailboxOnboardingStep,
  nextStepAfterConnectFailure,
  shouldDiscoverMailbox,
  type MailboxLeg,
  type MailboxOnboardingStep,
} from './mailbox-onboarding'

export type MailboxConnectionFormProps = {
  scope: MailboxConnectionScope
  clientsOnly?: boolean
  /** Explicit administrative scope; ordinary team doorways use the authenticated team. */
  teamId?: string
  /**
   * The stored connection, before the dialog closes — so a flow that continues
   * past connecting (Email addresses' next steps) knows the close that follows
   * is a success, not a cancel.
   */
  onConnected?: (connection: MailboxConnectionRecord) => void
  /**
   * What the doorway was on its way to do, as a query for the existing
   * account's page. Without it "Open existing" loses that intent: Add channel ›
   * Team opens the share review after a fresh connect, and an address that was
   * already connected landed on its settings with no review.
   */
  existingQuery?: string | undefined
  /** Opens straight onto the address step, for a flow chosen in another dialog. */
  googleReturnTo?: string | undefined
  initialProvider?: 'icloud'
  startOpen?: boolean
  /** Every way the dialog closes: cancel, connected, or handed to Google. */
  onClose?: () => void
}

/**
 * Ports and transports are strings, and they start empty.
 *
 * Empty has to be expressible, because the route treats a present field as an
 * instruction: a port input defaulted to 993 posts 993, the server cannot tell
 * that from a chosen value, and the sweep it would otherwise have run never
 * happens. That is not hypothetical — the browser suite caught exactly this,
 * with the leg step posting a 587 nobody had typed.
 *
 * So blank means "work it out" on every screen, the advanced form included.
 * That also makes the advanced form a genuine superset rather than an
 * alternative: somebody who knows only their hostname can give just that.
 */
type FormValues = {
  address: string
  imapHost: string
  imapPort: string
  imapSecurity: MailboxTransportSecurity | ''
  label: string
  password: string
  server: string
  smtpHost: string
  smtpPort: string
  smtpSecurity: MailboxTransportSecurity | ''
  teamId: string
  username: string
}

type DiscoveryCacheEntry = {
  key: string
  result: MailboxDiscoveryResult
}

type DiscoveryInFlight = {
  key: string
  promise: Promise<MailboxDiscoveryResult | null>
}

const createFormValues = (teamId = ''): FormValues => ({
  address: '',
  imapHost: '',
  imapPort: '',
  imapSecurity: '',
  label: '',
  password: '',
  server: '',
  smtpHost: '',
  smtpPort: '',
  smtpSecurity: '',
  teamId,
  username: '',
})

/** A port the server should honour, or nothing at all — never a placeholder. */
const statedPort = (value: string): number | undefined => {
  const port = Number(value.trim())
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : undefined
}

/** Present only when the person typed a usable port, so blank stays blank. */
const portFields = (leg: MailboxLeg, value: string) => {
  const port = statedPort(value)
  if (port === undefined) return {}
  return leg === 'imap' ? { imapPort: port } : { smtpPort: port }
}

/** Same rule for the transport: "Automatic" is the absence of an instruction. */
const securityFields = (leg: MailboxLeg, value: MailboxTransportSecurity | '') => {
  if (!value) return {}
  return leg === 'imap' ? { imapSecurity: value } : { smtpSecurity: value }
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
  scope, clientsOnly = false, teamId: namedTeamId, onConnected, onClose, initialProvider, googleReturnTo, existingQuery,
  startOpen = false,
}: MailboxConnectionFormProps) => {
  const { t } = useTranslation('mailConnections')
  const connect = useConnectMailbox()
  const { mutateAsync: discoverMailbox } = useDiscoverMailbox()
  const authorization = useAuthorizeCommsConnection()
  const openRoute = useOpenRoute()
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
    clearFeedback()
    try {
      if (provider === 'google') {
        await authorization.authorize({
          provider,
          ...(googleReturnTo ? { returnTo: googleReturnTo } : {}),
          capabilities: ['gmail.read', 'gmail.compose', 'gmail.send', 'gmail.modify'],
          ...(loginHint && isUsableEmailAddress(loginHint) ? { loginHint } : {}),
        })
        return
      }
      await authorization.authorize({ provider, ...(loginHint ? { loginHint } : {}) })
    } catch (cause) {
      setScreen('start')
      failWith(cause, t('setup.connectionRetry'))
      window.requestAnimationFrame(() => emailInput.current?.focus({ preventScroll: true }))
    }
  }

  const continueWithDiscovery = async (result: MailboxDiscoveryResult, confirmed = false) => {
    if (result.existingConnection && (!clientsOnly || result.existingConnection.scope === 'team')) {
      setScreen('existing')
      return
    }
    if (clientsOnly && result.provider === 'google' && isKnownGmailAddress(result.email)) {
      setScreen('password')
      return
    }
    const oauthProvider = clientsOnly ? null : commsOAuthProvider(result, scope)
    if (oauthProvider && (!result.ui.requiresProviderConfirmation || confirmed)) {
      await beginOAuth(oauthProvider, form.address.trim())
      return
    }

    let next = nextMailboxOnboardingStep(clientsOnly ? { ...result, existingConnection: undefined,
      authentication: { ...result.authentication, available: false } } : result, scope)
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

  /**
   * What the person has told us, and nothing more.
   *
   * Every screen posts through here, and what separates them is only which
   * fields they have filled in. An empty field is left out of the payload
   * rather than defaulted, because the route treats a present field as an
   * instruction: a placeholder posted as a value would silence the very sweep
   * the earlier screens depend on.
   */
  const connectPayload = (screen: MailboxOnboardingStep) => {
    const address = form.address.trim()
    const settings = screen === 'password' ? discovery?.trustedImapSmtp : undefined
    const base = {
      address,
      ...(clientsOnly ? { clientsOnly: true as const } : {}),
      label: form.label.trim() || address,
      password: form.password,
      scope,
      teamId: scope === 'team' ? form.teamId || null : null,
    }
    if (clientsOnly && discovery?.provider === 'google' && isKnownGmailAddress(address) && screen === 'password') return base

    // A trusted discovered configuration is a complete answer; it also decides
    // the username, which is the one thing an address cannot always give.
    if (settings) {
      return {
        ...base,
        imapHost: settings.imap.host,
        imapPort: settings.imap.port,
        imapSecurity: settings.imap.security,
        smtpHost: settings.smtp.host,
        smtpPort: settings.smtp.port,
        smtpSecurity: settings.smtp.security,
        username: settings.username === 'local_part'
          ? address.slice(0, address.indexOf('@'))
          : address,
      }
    }

    const username = form.username.trim()
    const identity = { ...base, ...(username ? { username } : {}) }

    if (screen === 'manual') {
      return {
        ...identity,
        imapHost: form.imapHost.trim(),
        smtpHost: form.smtpHost.trim(),
        ...portFields('imap', form.imapPort),
        ...portFields('smtp', form.smtpPort),
        ...securityFields('imap', form.imapSecurity),
        ...securityFields('smtp', form.smtpSecurity),
      }
    }

    if (screen === 'leg' && legToFix) {
      // The leg that already resolved is pinned so it is not swept again, and
      // cannot be re-resolved to something different while we fix the other.
      const working = legToFix === 'imap' ? diagnosis?.smtp : diagnosis?.imap
      const fixing = legToFix === 'imap'
        ? { imapHost: form.imapHost.trim(), ...portFields('imap', form.imapPort) }
        : { smtpHost: form.smtpHost.trim(), ...portFields('smtp', form.smtpPort) }
      const pinned = legToFix === 'imap'
        ? { smtpHost: working?.host, smtpPort: working?.port }
        : { imapHost: working?.host, imapPort: working?.port }
      return { ...identity, ...fixing, ...pinned }
    }

    // `password` without a discovered configuration, and `server`: the address
    // and the credential, plus one hostname when the person has given one.
    return { ...identity, ...(form.server.trim() ? { server: form.server.trim() } : {}) }
  }

  const connectMailbox = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (scope === 'team' && !form.teamId) return
    const from = screen
    clearFeedback()
    connect.mutate(connectPayload(from), {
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

  /**
   * "Open existing" opens the account. It used to scroll to an anchor that only
   * the account's own page carries, so from chat, Clients and settings alike it
   * closed the dialog and showed nothing.
   */
  const openExisting = () => {
    const existing = discovery?.existingConnection
    close()
    if (existing) void openRoute(existingMailboxPath(existing) + (existingQuery ?? ''))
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
    isDiscovering, isSubmittingDiscovery: isSubmittingDiscovery || authorization.isPending,
    legToFix, notice, open, providerAvailability,
    openExisting, returnToAddress, screen, set, setHelpOpen, setNotice, setOpen,
    showManual, t, technicalDetails
  }
}

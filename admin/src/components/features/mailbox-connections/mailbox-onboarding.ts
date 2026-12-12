import { MailboxConnectionDiagnosisSchema } from '@nessie/schemas'
import i18n from '../../../i18n/i18n'

import { connectedMailSettingsPath } from '../../../facades/mail/settings-path'
import type {
  MailboxConnectionDiagnosis,
  MailboxConnectionScope,
  MailboxDiscoveryResult,
} from '../../../lib/api-client'

/**
 * The discovery endpoint is deliberately described here instead of spread
 * through the UI. The server owns its evidence and trust decision; this file
 * only turns that decision into the next screen a person should see.
 */
export type MailboxOnboardingStep =
  | 'start'
  | 'existing'
  | 'confirmation'
  | 'password'
  | 'server'
  | 'leg'
  | 'manual'
  | 'shared-credential'

export const shouldDiscoverMailbox = (screen: MailboxOnboardingStep): boolean => screen === 'start'

/** Syntactic only: this enables Continue, not a claim that an address exists. */
export const isUsableEmailAddress = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())

export const isKnownGmailAddress = (address: string): boolean => /@(?:gmail\.com|googlemail\.com)$/i.test(address)

export const isHighConfidenceDiscovery = (result: MailboxDiscoveryResult): boolean =>
  !result.ui.requiresManualSettings
  && !result.ui.requiresProviderConfirmation

/**
 * The server withholds this property until both confidence and destination
 * trust are sufficient. The browser must not apply a second policy threshold.
 */
export const hasTrustedMailboxConfiguration = (result: MailboxDiscoveryResult): boolean =>
  result.trustedImapSmtp !== undefined
  && result.trustedImapSmtp !== null

/**
 * Google/Microsoft labels do not imply an OAuth registration. The discovery
 * service must explicitly select the Comms adapter before this flow may start
 * an OAuth window.
 */
export const commsOAuthProvider = (
  result: MailboxDiscoveryResult,
  scope: MailboxConnectionScope,
): 'google' | 'microsoft' | null => {
  if (
    (scope !== 'user' && result.provider !== 'google')
    || result.authentication.strategy !== 'oauth2'
    || !result.authentication.available
  ) {
    return null
  }
  return result.provider === 'google' || result.provider === 'microsoft'
    ? result.provider
    : null
}

/**
 * The page of the account discovery found already connected: a person's own
 * under their settings, a team's under Company connections. Google and
 * Microsoft accounts share the one provider-account address.
 */
export const existingMailboxPath = (
  existing: NonNullable<MailboxDiscoveryResult['existingConnection']>,
): string => connectedMailSettingsPath({
  id: existing.id,
  scope: existing.scope === 'team' ? 'shared' : 'personal',
  source: existing.kind === 'mailbox_connection' ? 'mailbox' : 'gmail',
})

/**
 * Where an address goes next.
 *
 * `requiresManualSettings` used to end here, at the ten-field advanced form.
 * It no longer does: not knowing a domain's settings is not the same as needing
 * a person to type them, because the connect route now finds the endpoints
 * itself once it has a credential to try them with. So an undiscoverable domain
 * asks for a password like any other, and the form only escalates when that
 * attempt comes back with something it cannot resolve on its own.
 */
export const nextMailboxOnboardingStep = (
  result: MailboxDiscoveryResult,
  scope: MailboxConnectionScope,
): MailboxOnboardingStep => {
  if (result.existingConnection) return 'existing'
  if (result.ui.requiresProviderConfirmation) return 'confirmation'
  if (commsOAuthProvider(result, scope)) return 'start'
  if (scope === 'team' && result.authentication.strategy === 'oauth2') return 'shared-credential'
  if (result.ui.requiresAdvancedSettings) return 'shared-credential'
  if (result.authentication.strategy === 'oauth2') return 'shared-credential'
  return 'password'
}

/**
 * The escalation ladder, driven by the server's per-leg diagnosis.
 *
 * Each rung asks for strictly more than the last and never more than it needs:
 * a password, then one mail-server hostname, then the one leg that is still
 * missing, and only then every field. The rule that keeps it a ladder is that a
 * step never repeats itself — a screen that failed on the settings it just
 * collected has nothing further to learn by asking for them again.
 */
export const nextStepAfterConnectFailure = (
  current: MailboxOnboardingStep,
  diagnosis: MailboxConnectionDiagnosis | null,
): MailboxOnboardingStep => {
  // Without a diagnosis there is nothing to reason from, and the person is
  // better served by the screen that can express anything than by a guess.
  if (!diagnosis) return current === 'manual' ? 'manual' : 'server'
  // The credential is the problem, not the endpoints. Every other screen would
  // be asking them to fix something that is not broken.
  if (isCredentialRejection(diagnosis)) return current
  const failing = failingLeg(diagnosis)
  // One leg resolved: the password works and a single server is missing. That
  // is the narrowest question left, and `leg` is the screen that asks only it.
  if (failing && current !== 'leg') return 'leg'
  if (current === 'password') return 'server'
  return 'manual'
}

export const isCredentialRejection = (diagnosis: MailboxConnectionDiagnosis): boolean =>
  diagnosis.imap.failure === 'credential_rejected'
  || diagnosis.smtp.failure === 'credential_rejected'

/** The one leg still missing, or null when both or neither resolved. */
export const failingLeg = (
  diagnosis: MailboxConnectionDiagnosis,
): MailboxLeg | null => {
  if (diagnosis.imap.ok === diagnosis.smtp.ok) return null
  return diagnosis.imap.ok ? 'smtp' : 'imap'
}

export type MailboxLeg = 'imap' | 'smtp'



/**
 * The refusal's `details`, when it is the per-leg shape. Parsed rather than
 * cast: it arrives as `unknown` off an error envelope, and a shape this drives
 * screens from is not one to assume.
 */
export const mailboxConnectionDiagnosis = (
  cause: unknown,
): MailboxConnectionDiagnosis | null => {
  if (typeof cause !== 'object' || cause === null || !('details' in cause)) return null
  const parsed = MailboxConnectionDiagnosisSchema.safeParse(
    (cause as { details?: unknown }).details,
  )
  return parsed.success ? parsed.data : null
}

export const connectorMethodLabel = (type: string, t: (key: string) => string): string => {
  switch (type) {
    case 'gmail_api':
      return 'Gmail'
    case 'microsoft_graph':
      return 'Microsoft 365'
    case 'jmap':
      return 'JMAP'
    case 'imap_smtp':
      return t('setup.mailServer')
    default:
      return t('setup.email')
  }
}

export const unavailableAuthenticationMessage = (
  result: MailboxDiscoveryResult,
  t: (key: string, options?: { provider?: string }) => string,
): string => {
  switch (result.authentication.unavailableReason) {
    case 'not_configured':
      return t('setup.providerNotConfigured')
    case 'not_supported':
      return t('setup.providerNotSupported')
    default:
      return t('setup.secureCredentialNeeded', { provider: result.ui.providerName })
  }
}

export const appPasswordAccountName = (result: MailboxDiscoveryResult): string =>
  result.provider === 'apple' ? 'Apple Account' : `${result.ui.providerName} account`

type MailboxProviderFamily = MailboxDiscoveryResult['provider']

/**
 * Where a person actually issues an app-specific password, taken from each
 * provider's own current documentation rather than from a pattern. A provider
 * whose page has not been verified is deliberately absent: guidance with no
 * link is a smaller failure than guidance with a wrong one.
 */
export const appPasswordPages: Partial<Record<MailboxProviderFamily, string>> = {
  apple: 'https://account.apple.com',
  fastmail: 'https://app.fastmail.com/settings/security',
  google: 'https://myaccount.google.com/apppasswords',
  yahoo: 'https://login.yahoo.com/account/security',
  zoho: 'https://accounts.zoho.com',
}

export const appPasswordPageUrl = (result: MailboxDiscoveryResult): string | null =>
  appPasswordPages[result.provider] ?? null

/**
 * The mark shown beside a provider. The keys are discovery's `ui.providerIcon`
 * values plus `icloud`, which the address screen's shortcut rows use directly;
 * a provider with no brand mark (Fastmail, Zoho, anything unrecognised) falls
 * back to the envelope rather than to an initial, so no row renders a letter
 * where its neighbours render a logo.
 */
export type MailboxProviderIcon =
  | { iconName: 'apple' | 'google' | 'microsoft' | 'yahoo'; kind: 'brand' }
  | { iconName: 'envelope'; kind: 'envelope' }

const PROVIDER_ICONS: Record<string, MailboxProviderIcon> = {
  apple: { iconName: 'apple', kind: 'brand' },
  google: { iconName: 'google', kind: 'brand' },
  icloud: { iconName: 'apple', kind: 'brand' },
  microsoft: { iconName: 'microsoft', kind: 'brand' },
  yahoo: { iconName: 'yahoo', kind: 'brand' },
}

const ENVELOPE_ICON: MailboxProviderIcon = { iconName: 'envelope', kind: 'envelope' }

export const providerIcon = (icon: string): MailboxProviderIcon =>
  PROVIDER_ICONS[icon] ?? ENVELOPE_ICON

type CodedError = { code?: string; message?: string }

/**
 * The code a person may quote to support: upper-cased, punctuation folded to
 * `_`, and length-capped, so a provider string can never smuggle markup or a
 * paragraph of server detail into the technical-details disclosure.
 */
export const mailboxErrorCode = (cause: unknown): string | null => {
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return null
  const raw = String((cause as CodedError).code ?? '')
  const code = raw.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return code ? code.slice(0, 64) : null
}

export const mailboxErrorMessage = (cause: unknown, fallback: string, t: (key: string) => string): string => {
  switch (mailboxErrorCode(cause) ?? '') {
    case 'INVALID_EMAIL_ADDRESS':
      return t('setup.validEmail')
    case 'ADDRESS_TAKEN':
    case 'ALREADY_CONNECTED':
      return t('setup.existing')
    case 'CREDENTIAL_REJECTED':
    case 'AUTH_FAILED':
      return t('setup.credentialsRejected')
    case 'APP_PASSWORD_REQUIRED':
    case 'APPLICATION_PASSWORD_REQUIRED':
      return t('setup.appPasswordRequired')
    case 'TEST_FAILED':
      return t('setup.testFailed')
    case 'OAUTH_CANCELLED':
    case 'OAUTH_CANCELED':
    case 'AUTHORIZATION_CANCELLED':
    case 'USER_CANCELLED':
      return t('setup.connectionCancelled')
    case 'ACCESS_DENIED':
    case 'CONSENT_DENIED':
    case 'CONSENT_REQUIRED':
    case 'SCOPES_DENIED':
      return t('setup.consentRequired')
    case 'ADMIN_BLOCKED':
    case 'ADMIN_CONSENT_REQUIRED':
    case 'APP_BLOCKED':
    case 'TENANT_POLICY_BLOCKED':
      return t('setup.adminBlocked')
    case 'PROVIDER_UNAVAILABLE':
    case 'PROVIDER_OUTAGE':
    case 'RATE_LIMITED':
    case 'TOO_MANY_REQUESTS':
      return t('setup.providerUnavailable')
    case 'SERVER_UNAVAILABLE':
    case 'CONNECTION_FAILED':
      return t('setup.serverConnectionFailed')
    case 'INVALID_CERTIFICATE':
    case 'TLS_FAILED':
    case 'INSECURE_CONNECTION':
      return t('setup.secureConnectionFailed')
    case 'DISCOVERY_EXHAUSTED':
    case 'DISCOVERY_FAILED':
      return t('setup.discoveryFailed')
    // Deployment configuration, not a transient failure: retrying cannot
    // succeed, so the copy must not invite one.
    case 'PROVIDER_NOT_CONFIGURED':
      return t('setup.providerNotConfigured')
    case 'NOT_IMPLEMENTED':
      return t('setup.providerNotReady')
    case 'PUBLIC_ORIGIN_NOT_CONFIGURED':
      return t('setup.publicOriginNotConfigured')
    default:
      return fallback
  }
}

/** Neither leg found a server to talk to: nothing answered, so nothing was found. */
const foundNoMailServer = (diagnosis: MailboxConnectionDiagnosis): boolean =>
  [diagnosis.imap, diagnosis.smtp].every((leg) =>
    !leg.ok && (leg.failure === 'unreachable' || leg.failure === 'no_candidate'))

/**
 * The sentence for a refused connect. The per-leg diagnosis is more specific
 * than the code: a `SERVER_UNAVAILABLE` where neither leg reached any server
 * means no mail server was found, which the code's own sentence ("we found your
 * email settings…") would contradict on the very screen that asks where the
 * mail lives.
 */
export const mailboxConnectFailureMessage = (
  cause: unknown,
  diagnosis: MailboxConnectionDiagnosis | null,
  fallback: string,
  t: (key: string) => string,
): string => diagnosis && foundNoMailServer(diagnosis)
  ? t('setup.noServerFound')
  : mailboxErrorMessage(cause, fallback, t)

/** Domain only. The local part is never diagnostic and is nobody's business. */
export const mailboxAddressDomain = (address: string): string | null => {
  const at = address.lastIndexOf('@')
  if (at <= 0) return null
  const domain = address.slice(at + 1).trim().toLowerCase()
  return domain || null
}

const confidencePercent = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 0, style: 'percent' })
    .format(Math.min(Math.max(value, 0), 1))

const technicalText = (
  key: string,
  fallback: string,
  values: Record<string, string | number> = {},
): string => i18n.t(key, { ns: 'mailConnections', defaultValue: fallback, ...values })

const evidenceSummary = (result: MailboxDiscoveryResult, locale: string): string =>
  result.evidence.length === 0
    ? technicalText('setup.noEvidence', 'none')
    : result.evidence
      .map((entry) => technicalText('setup.evidenceEntry', '{{source}} {{score}}{{trusted}}', {
        source: entry.source,
        score: new Intl.NumberFormat(locale).format(entry.score),
        trusted: entry.trustedForCredentials ? ` · ${technicalText('setup.trusted', 'trusted')}` : '',
      }))
      .join(', ')

/**
 * What support needs and nothing more: the sanitised code, the domain, and the
 * server's own confidence and evidence. No credential and no full address ever
 * reaches these lines, because neither is passed in.
 */
export const mailboxTechnicalDetails = (input: {
  address: string
  code: string | null
  result: MailboxDiscoveryResult | null
}, locale = i18n.resolvedLanguage ?? i18n.language): string[] => {
  const lines: string[] = []
  if (input.code) lines.push(technicalText('setup.errorCodeLine', 'Error code: {{code}}', { code: input.code }))
  const domain = input.result?.domain ?? mailboxAddressDomain(input.address)
  if (domain) lines.push(technicalText('setup.domainLine', 'Domain: {{domain}}', { domain }))
  if (input.result) {
    lines.push(technicalText('setup.configurationConfidenceLine', 'Configuration confidence: {{percent}}', {
      percent: confidencePercent(input.result.configurationConfidence, locale),
    }))
    lines.push(
      technicalText('setup.credentialTrustLine', 'Credential destination trust: {{percent}}', {
        percent: confidencePercent(input.result.credentialDestinationTrust, locale),
      }),
    )
    lines.push(technicalText('setup.evidenceLine', 'Evidence: {{evidence}}', {
      evidence: evidenceSummary(input.result, locale),
    }))
  }
  return lines
}

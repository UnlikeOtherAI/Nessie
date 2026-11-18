/**
 * What went wrong, and what we say about it.
 *
 * Two jobs that belong together and nowhere else: turning whatever was thrown
 * into one of a closed set of codes, and turning a code into the sentence a
 * person reads. They sit apart from the state machine because they are the
 * flow's *vocabulary* — the panel and the machine both need it, and neither
 * owns it.
 *
 * Every sentence names the person's next action. An error that answers no
 * question was cut rather than softened.
 */

import { appText } from '../../i18n/apps'

export const CONNECT_ERROR_CODES = [
  'AUTH_CANCELLED',
  'AUTH_EXPIRED',
  'AUTH_FAILED',
  'SERVER_UNREACHABLE',
  'SERVER_ACCESS_DENIED',
  'SERVER_INVALID',
  'MCP_INITIALIZATION_FAILED',
  'CAPABILITY_DISCOVERY_FAILED',
  'OAUTH_DISCOVERY_FAILED',
  'CLIENT_APPROVAL_REQUIRED',
  'CLIENT_REGISTRATION_FAILED',
  'CONNECTION_FIELDS_INVALID',
  'CONNECTION_ADDRESS_DIFFERENT',
  'CONNECTION_FAILED',
] as const

export type ConnectErrorCode = (typeof CONNECT_ERROR_CODES)[number]

export const isConnectErrorCode = (value: unknown): value is ConnectErrorCode =>
  typeof value === 'string'
  && (CONNECT_ERROR_CODES as readonly string[]).includes(value)

/**
 * A thrown value, classified.
 *
 * The API client throws a bare `Error` carrying only the server's message, so a
 * code is read from an error object that has one and otherwise from a message
 * that *is* exactly a code. Anything else is `CONNECTION_FAILED` with the raw
 * text kept as technical detail — guessing a specific cause from prose would
 * put a confident wrong sentence in front of a person.
 */
export const normalizeConnectError = (
  error: unknown,
): { code: ConnectErrorCode; detail: string | null } => {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown; details?: unknown }
    // An existing connection at another address: a separate fact with a separate remedy.
    const issues = (candidate.details as { connectionFields?: { code?: unknown }[] } | undefined)?.connectionFields
    if (candidate.code === 'CONNECTION_FIELDS_INVALID' && issues?.some((issue) => issue.code === 'different')) {
      return { code: 'CONNECTION_ADDRESS_DIFFERENT', detail: null }
    }
    if (isConnectErrorCode(candidate.code)) {
      const message = typeof candidate.message === 'string' ? candidate.message : null
      return { code: candidate.code, detail: message }
    }
  }
  const message = error instanceof Error ? error.message : null
  if (isConnectErrorCode(message)) return { code: message, detail: null }
  return { code: 'CONNECTION_FAILED', detail: message }
}

export type ConnectErrorPresentation = {
  message: string
  /**
   * Whether a retry button belongs beside the sentence. Null where the sentence
   * already names a different action, so the panel does not offer two.
   */
  retryLabel: string | null
  /** Cancelling is a legitimate choice, so it is information, not damage. */
  tone: 'danger' | 'info'
}

export type ConnectErrorNames = {
  appName: string
  /** The sign-in provider's name when it differs from the app's. */
  providerName?: string | null
}

export const connectErrorPresentation = (
  code: ConnectErrorCode,
  names: ConnectErrorNames,
): ConnectErrorPresentation => {
  const app = names.appName
  const provider = names.providerName ?? names.appName
  const tryAgain = appText('connectFlow.tryAgain')

  const keyByCode: Record<ConnectErrorCode, string> = {
    AUTH_CANCELLED: 'authCancelled',
    AUTH_EXPIRED: 'authExpired',
    AUTH_FAILED: 'authFailed',
    SERVER_UNREACHABLE: 'serverUnreachable',
    SERVER_ACCESS_DENIED: 'serverAccessDenied',
    SERVER_INVALID: 'serverInvalid',
    MCP_INITIALIZATION_FAILED: 'initializationFailed',
    CAPABILITY_DISCOVERY_FAILED: 'capabilityDiscoveryFailed',
    OAUTH_DISCOVERY_FAILED: 'oauthDiscoveryFailed',
    CLIENT_APPROVAL_REQUIRED: 'clientApprovalRequired',
    CLIENT_REGISTRATION_FAILED: 'clientRegistrationFailed',
    CONNECTION_FIELDS_INVALID: 'connectionFieldsInvalid',
    CONNECTION_ADDRESS_DIFFERENT: 'connectionAddressDifferent',
    CONNECTION_FAILED: 'connectionFailed',
  }
  // Trying the same address again cannot help; the person corrects it first.
  const noRetry = code === 'CAPABILITY_DISCOVERY_FAILED' || code === 'CLIENT_APPROVAL_REQUIRED'
    || code === 'CONNECTION_FIELDS_INVALID' || code === 'CONNECTION_ADDRESS_DIFFERENT'
  return {
    message: appText(`connectFlow.${keyByCode[code]}`, { app, provider }),
    retryLabel: noRetry ? null : tryAgain,
    tone: code === 'AUTH_CANCELLED' ? 'info' : 'danger',
  }
}

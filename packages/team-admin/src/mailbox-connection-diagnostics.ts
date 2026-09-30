import {
  ImapError, MailDialError, MailWireError, SmtpError,
  type MailboxLegResolution, type MailboxResolution,
} from '@nessie/agent-mail'
import type {
  MailboxConnectionDiagnosis, MailboxConnectionRecord, MailboxLegDiagnosis,
} from '@nessie/schemas'
import type { MailboxConnectionRow } from './mailbox-connection-endpoints.js'

export type MailboxConnectionRefusal =
  | 'not_permitted'
  | 'team_not_found'
  | 'connection_not_found'
  | 'invalid_address'
  | 'address_taken'
  | 'credential_rejected'
  | 'invalid_certificate'
  | 'server_unavailable'
  | 'test_failed'
  | 'agent_not_found'

export class MailboxConnectionError extends Error {
  constructor(
    readonly refusal: MailboxConnectionRefusal,
    message: string,
    /**
     * Present when the refusal came from resolving endpoints. It is what lets
     * the form ask for the one setting that is still missing instead of
     * offering the whole advanced screen to somebody whose inbox already
     * worked.
     */
    readonly diagnosis?: MailboxConnectionDiagnosis,
  ) {
    super(message)
    this.name = 'MailboxConnectionError'
  }
}

type ConnectionWithAccess = MailboxConnectionRow & {
  agentAccess?: { agentId: string }[]
}

export type MailboxConnectionTestFailure = Extract<
  MailboxConnectionRefusal,
  'credential_rejected' | 'invalid_certificate' | 'server_unavailable' | 'test_failed'
>

const NETWORK_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
])

/**
 * Protocol layers carry structural failure classes. Keep them through the
 * connection boundary rather than deriving a diagnosis from an error message.
 */
export const mailboxConnectionTestFailure = (
  error: unknown,
): MailboxConnectionTestFailure => {
  if (
    (error instanceof ImapError || error instanceof SmtpError)
    && error.kind === 'auth'
  ) return 'credential_rejected'
  if (error instanceof MailDialError && error.kind === 'certificate') {
    return 'invalid_certificate'
  }
  if (
    error instanceof MailDialError
    || error instanceof MailWireError
    || (typeof error === 'object' && error !== null
      && NETWORK_ERROR_CODES.has((error as NodeJS.ErrnoException).code ?? ''))
    || (error instanceof SmtpError && error.kind === 'transient')
  ) return 'server_unavailable'
  return 'test_failed'
}

/**
 * The only diagnostics we persist or show for a mailbox connection.
 *
 * Protocol error text is untrusted provider input: a remote server chooses it,
 * so it can carry credentials, host details, or instructions aimed at whoever
 * reads them — a person on the connector card, or a model that receives the
 * tool failure. Keep the failure classification, never the provider's wording.
 */
export const mailboxConnectionFailureMessage = (
  failure: MailboxConnectionTestFailure,
): string => {
  switch (failure) {
    case 'credential_rejected':
      return 'The email address or password was not accepted.'
    case 'invalid_certificate':
      return 'We cannot connect securely to this mail server.'
    case 'server_unavailable':
      return 'The mail server is temporarily unavailable.'
    default:
      return 'The mailbox connection test could not be completed.'
  }
}

/**
 * A row may predate the structural-diagnostics boundary, or be written by a
 * path that has not been through it. A presenter is a security boundary too,
 * so it derives the remedy from `status` instead of ever returning the stored
 * text verbatim.
 */
const mailboxConnectionStatusMessage = (
  status: MailboxConnectionRecord['status'],
): string | null =>
  status === 'needs_reauthorization'
    ? mailboxConnectionFailureMessage('credential_rejected')
    : null

/**
 * The presenter. It cannot emit the credential — the password lives in a
 * separate table that no read here joins — and it is the only shape that
 * reaches a browser.
 */
export const presentMailboxConnection = (
  connection: ConnectionWithAccess,
): MailboxConnectionRecord => ({
  address: connection.address,
  agentIds: (connection.agentAccess ?? []).map((row) => row.agentId),
  createdByUserId: connection.createdByUserId,
  id: connection.id,
  imapHost: connection.imapHost,
  imapPort: connection.imapPort,
  imapSecurity: connection.imapSecurity,
  label: connection.label,
  lastVerifiedAt: connection.lastVerifiedAt?.toISOString() ?? null,
  ownerUserId: connection.ownerUserId,
  scope: connection.ownerUserId ? 'user' : 'team',
  smtpHost: connection.smtpHost,
  smtpPort: connection.smtpPort,
  smtpSecurity: connection.smtpSecurity,
  status: connection.status,
  statusReason: mailboxConnectionStatusMessage(connection.status),
  teamId: connection.teamId,
  username: connection.username,
})

/**
 * One leg's outcome, in the shape a browser receives. The endpoint it names is
 * either a hostname the person typed or one derived from their own address
 * domain — the resolver has no other source — so naming it tells them which
 * server we mean without disclosing anything they did not already supply.
 */
const legDiagnosis = (leg: MailboxLegResolution): MailboxLegDiagnosis => {
  if (leg.ok) {
    return { host: leg.endpoint.host, ok: true, port: leg.endpoint.port }
  }
  const last = leg.tried.at(-1)
  return {
    failure: leg.failure,
    ok: false,
    ...(last ? { host: last.host, port: last.port } : {}),
  }
}

const INCOMING = 'incoming mail (IMAP) server'
const OUTGOING = 'outgoing mail (SMTP) server'

/**
 * What to say when endpoints could not be resolved.
 *
 * Deliberately per leg. "Could not connect this mailbox" is true of every
 * failure and therefore useless: a person whose inbox was reached and whose
 * sending was not needs to be told that, because the only thing left to fix is
 * one server. The refusal code still collapses to the four the API already
 * maps, so nothing downstream has to learn a new vocabulary — the detail rides
 * on `diagnosis` instead.
 */
export const mailboxResolutionRefusal = (
  resolution: MailboxResolution,
): MailboxConnectionError => {
  const diagnosis: MailboxConnectionDiagnosis = {
    imap: legDiagnosis(resolution.imap),
    smtp: legDiagnosis(resolution.smtp),
  }
  const failures = [resolution.imap, resolution.smtp]
    .filter((leg): leg is Extract<MailboxLegResolution, { ok: false }> => !leg.ok)

  if (failures.some((leg) => leg.failure === 'credential_rejected')) {
    return new MailboxConnectionError(
      'credential_rejected',
      'The email address or password was not accepted.',
      diagnosis,
    )
  }
  if (failures.some((leg) => leg.failure === 'insecure')) {
    const host = failures.find((leg) => leg.failure === 'insecure')?.tried.at(-1)?.host
    return new MailboxConnectionError(
      'invalid_certificate',
      host
        ? `We reached ${host} but could not open a secure connection to it.`
        : 'We cannot connect securely to this mail server.',
      diagnosis,
    )
  }

  // A hostname that produced no candidate at all was refused before any dial —
  // it is not a public mail hostname. Reporting that as "nothing answered"
  // would send somebody hunting for a network fault they do not have.
  if (failures.every((leg) => leg.failure === 'no_candidate')) {
    return new MailboxConnectionError(
      'invalid_address',
      'That mail server name cannot be used. Enter a public host name, such as '
        + 'mail.company.com.',
      diagnosis,
    )
  }

  // Naming the leg that *did* work is the useful half: it tells the person the
  // password is right and the only thing left to fix is one host or port.
  const reached = resolution.imap.ok ? INCOMING : resolution.smtp.ok ? OUTGOING : null
  const missing = resolution.imap.ok ? OUTGOING : INCOMING
  const message = reached === null
    ? 'We could not find a mail server for this address. Enter its settings to continue.'
    : `We connected to your ${reached}, but could not reach an ${missing}. `
      + 'Enter its settings to continue.'
  return new MailboxConnectionError('server_unavailable', message, diagnosis)
}


/** Only the provider saying "no" is a credential problem. */
export const isCredentialRejection = (error: unknown): boolean =>
  typeof error === 'object'
  && error !== null
  && 'kind' in error
  && (error as { kind?: string }).kind === 'auth'


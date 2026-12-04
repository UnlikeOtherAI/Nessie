import type { EditableMailboxConnection } from '@nessie/schemas'

import type {
  MailboxConnectionDiagnosis, MailboxConnectionRecord, MailboxTransportSecurity,
} from '../../../lib/api-client'
import type { UpdateMailboxInput } from '../../../facades/mailbox-connections/hooks'
import { isCredentialRejection, mailboxErrorCode } from './mailbox-onboarding'

/** The edit form's fields. Ports are strings because that is what a person types. */
export type MailboxEditValues = {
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

/** What an edit is compared against: the stored record, with or without its agent list. */
type StoredMailbox = Omit<MailboxConnectionRecord, 'agentIds'>

/** The form opens on what is stored. The password is never read back, so it starts empty. */
export const mailboxEditValues = (connection: StoredMailbox): MailboxEditValues => ({
  imapHost: connection.imapHost,
  imapPort: String(connection.imapPort),
  imapSecurity: connection.imapSecurity,
  label: connection.label,
  password: '',
  smtpHost: connection.smtpHost,
  smtpPort: String(connection.smtpPort),
  smtpSecurity: connection.smtpSecurity,
  username: connection.username,
})

const port = (value: string): number | undefined => {
  const parsed = Number(value.trim())
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535 ? parsed : undefined
}

/** Host names are compared as the server compares them: letter case is not a move. */
const sameHost = (left: string, right: string): boolean => left.trim().toLowerCase() === right.toLowerCase()

/**
 * What the form cannot send as it stands, so that nothing a person typed is
 * dropped in silence: an emptied server, or a port that is not one. A port may
 * be left empty only beside a server that moved, where empty means "work the
 * new one out".
 */
export const mailboxEditProblem = (
  connection: StoredMailbox,
  values: MailboxEditValues,
): 'server' | 'port' | null => {
  if (!values.imapHost.trim() || !values.smtpHost.trim()) return 'server'
  const legs = [
    { moved: !sameHost(values.imapHost, connection.imapHost), port: values.imapPort },
    { moved: !sameHost(values.smtpHost, connection.smtpHost), port: values.smtpPort },
  ]
  return legs.some((leg) => leg.port.trim() ? port(leg.port) === undefined : !leg.moved) ? 'port' : null
}

/**
 * What an edit sends: only what the person changed.
 *
 * A field left as it was is left out, because the route keeps what it is not
 * given and proves what it is. That matters twice over: a rename must not dial
 * the mail servers, and a server moved to a new host must not carry the old
 * server's port with it, which is why an untouched port is omitted and the
 * route works the new one out. An empty password keeps the stored one. An
 * emptied name or username goes back to the address, as it does on connect.
 */
export const mailboxEditChanges = (
  connection: StoredMailbox,
  values: MailboxEditValues,
): Omit<UpdateMailboxInput, 'connectionId'> => {
  const label = values.label.trim() || connection.address
  const username = values.username.trim() || connection.address
  const imapHost = values.imapHost.trim()
  const smtpHost = values.smtpHost.trim()
  const imapPort = port(values.imapPort)
  const smtpPort = port(values.smtpPort)
  return {
    ...(label !== connection.label ? { label } : {}),
    ...(username !== connection.username ? { username } : {}),
    ...(values.password ? { password: values.password } : {}),
    ...(imapHost && !sameHost(imapHost, connection.imapHost) ? { imapHost } : {}),
    ...(imapPort !== undefined && imapPort !== connection.imapPort ? { imapPort } : {}),
    ...(values.imapSecurity && values.imapSecurity !== connection.imapSecurity
      ? { imapSecurity: values.imapSecurity } : {}),
    ...(smtpHost && !sameHost(smtpHost, connection.smtpHost) ? { smtpHost } : {}),
    ...(smtpPort !== undefined && smtpPort !== connection.smtpPort ? { smtpPort } : {}),
    ...(values.smtpSecurity && values.smtpSecurity !== connection.smtpSecurity
      ? { smtpSecurity: values.smtpSecurity } : {}),
  }
}

/**
 * Moving a server to another host needs the password typed with it: the route
 * never sends a stored password to a host it was not proved on, and saying so
 * on the field is kinder than a refusal after the round trip.
 */
export const mailboxEditNeedsPassword = (
  changes: Omit<UpdateMailboxInput, 'connectionId'>,
): boolean => !changes.password && (changes.imapHost !== undefined || changes.smtpHost !== undefined)

/**
 * Why some of the sign-in cannot be changed by this person, or null when all
 * of it can. A shared mailbox keeps the sign-in sharing proved unless an owner
 * or admin changes it; an address connected for Clients signs in as itself, on
 * its provider's servers or its own domain's.
 */
export const mailboxEditLockNote = (
  connection: Pick<EditableMailboxConnection, 'canChangeServers' | 'canChangeUsername' | 'clientsOnly'>,
  t: (key: string) => string,
): string | null => {
  if (connection.clientsOnly) return t(connection.canChangeServers ? 'edit.usernameFixed' : 'edit.providerServers')
  return connection.canChangeServers && connection.canChangeUsername ? null : t('edit.serversLocked')
}

/**
 * The sentence for a refused edit. An edit is not a connect: nothing was
 * "found", the person may have typed neither an address nor a password, and
 * two servers are on the form, so the message names the one that refused.
 */
export const mailboxEditFailureMessage = (
  cause: unknown,
  diagnosis: MailboxConnectionDiagnosis | null,
  connection: Pick<EditableMailboxConnection, 'canChangeServers' | 'canChangeUsername' | 'clientsOnly'>,
  t: (key: string) => string,
): string => {
  const code = mailboxErrorCode(cause)
  if (code === 'PASSWORD_REQUIRED') return t('edit.passwordRequired')
  if (code === 'RATE_LIMITED') return t('edit.tooManyChecks')
  if (code === 'NOT_PERMITTED') return mailboxEditLockNote(connection, t) ?? t('edit.failed')
  if (code === 'CONNECTION_NOT_FOUND') return t('edit.changedMeanwhile')
  if (diagnosis) {
    if (isCredentialRejection(diagnosis)) return t('edit.credentialsRejected')
    if (diagnosis.imap.failure === 'insecure' || diagnosis.smtp.failure === 'insecure') {
      return t('setup.secureConnectionFailed')
    }
    if (!diagnosis.imap.ok && !diagnosis.smtp.ok) return t('edit.serversFailed')
    if (!diagnosis.imap.ok) return t('edit.incomingFailed')
    if (!diagnosis.smtp.ok) return t('edit.outgoingFailed')
  }
  if (code === 'CREDENTIAL_REJECTED') return t('edit.credentialsRejected')
  if (code === 'INVALID_CERTIFICATE') return t('setup.secureConnectionFailed')
  if (code === 'SERVER_UNAVAILABLE') return t('edit.serversFailed')
  return t('edit.failed')
}

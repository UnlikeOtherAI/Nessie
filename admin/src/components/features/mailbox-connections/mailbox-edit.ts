import type { MailboxConnectionRecord, MailboxTransportSecurity } from '../../../lib/api-client'
import type { UpdateMailboxInput } from '../../../facades/mailbox-connections/hooks'

/**
 * The edit form's fields. Ports are strings and the transport may be empty, as
 * in the connect form: blank means "work it out", which a number cannot say.
 */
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

/** The form opens on what is stored. The password is never read back, so it starts empty. */
export const mailboxEditValues = (connection: MailboxConnectionRecord): MailboxEditValues => ({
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

/**
 * What an edit sends: only what the person changed.
 *
 * A field left as it was is left out, because the route keeps what it is not
 * given and proves what it is. That matters twice over: a rename must not dial
 * the mail servers, and a server moved to a new host must not carry the old
 * server's port with it, which is why an untouched port is omitted and the
 * route works the new one out. An empty password keeps the stored one.
 */
export const mailboxEditChanges = (
  connection: MailboxConnectionRecord,
  values: MailboxEditValues,
): Omit<UpdateMailboxInput, 'connectionId'> => {
  const label = values.label.trim()
  const username = values.username.trim()
  const imapHost = values.imapHost.trim()
  const smtpHost = values.smtpHost.trim()
  const imapPort = port(values.imapPort)
  const smtpPort = port(values.smtpPort)
  return {
    ...(label && label !== connection.label ? { label } : {}),
    ...(username && username !== connection.username ? { username } : {}),
    ...(values.password ? { password: values.password } : {}),
    ...(imapHost && imapHost !== connection.imapHost ? { imapHost } : {}),
    ...(imapPort !== undefined && imapPort !== connection.imapPort ? { imapPort } : {}),
    ...(values.imapSecurity && values.imapSecurity !== connection.imapSecurity
      ? { imapSecurity: values.imapSecurity } : {}),
    ...(smtpHost && smtpHost !== connection.smtpHost ? { smtpHost } : {}),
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

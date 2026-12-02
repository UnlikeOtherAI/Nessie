import { UpdateMailboxConnectionProgramInputSchema, type EditableMailboxConnection } from '@nessie/schemas'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

import type { UpdateMailboxInput } from '../../../facades/mailbox-connections/hooks'
import { mailboxErrorCode } from './mailbox-onboarding'

type Changes = Omit<UpdateMailboxInput, 'connectionId'>

/** What the Edit doorway gives its page tools: the read its form opens on, and the save its Save makes. */
export type MailboxEditPageToolOwner = {
  /** The doorway is still on the page, in the team it was opened in. */
  available: () => boolean
  read: () => Promise<EditableMailboxConnection>
  save: (changes: Changes) => Promise<{ label: string; status: string }>
}

const refused = (cause: unknown, fallback: string) => ({
  status: 'failed', error: mailboxErrorCode(cause)?.toLowerCase() ?? fallback,
})

const port = { type: 'integer', minimum: 1, maximum: 65_535 }
const security = { type: 'string', enum: ['tls', 'starttls'] }

/**
 * The page tools of a connected mailbox's **Edit**: everything a person does
 * in that form except the two things only they type. A password is never an
 * argument, and neither is a mail server, because moving a mailbox to another
 * server needs its password with it. The save goes through the form's own
 * mutation, so it is proved, refused and audited exactly as a pressed Save is.
 */
export const mailboxEditPageTools = (owner: MailboxEditPageToolOwner): SiteAgentCapabilityDefinition[] => [{
  name: 'email_account_settings_read',
  description: 'Read what Edit opens on for this email account: its name, address, username, mail servers, ports, '
    + 'transport security and state, and whether its servers and username may be changed by you. The password is '
    + 'never returned.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: false },
  execute: async () => {
    if (!owner.available()) return { status: 'failed', error: 'current_email_account_required' }
    try {
      const account = await owner.read()
      return { status: 'observed', account: {
        address: account.address, canChangeServers: account.canChangeServers,
        canChangeUsername: account.canChangeUsername, imapHost: account.imapHost, imapPort: account.imapPort,
        imapSecurity: account.imapSecurity, label: account.label, smtpHost: account.smtpHost,
        smtpPort: account.smtpPort, smtpSecurity: account.smtpSecurity, state: account.status,
        username: account.username,
      } }
    } catch (cause) {
      return refused(cause, 'read_failed')
    }
  },
}, {
  name: 'email_account_settings_save',
  description: 'Save changes to this email account as its Edit form does: its name (label), username, ports or '
    + 'transport security. Send only the fields to change. New sign-in settings are checked against the mail '
    + 'servers before they are saved, and nothing is disconnected. A new password, or another mail server, is '
    + 'typed by the person in Edit: neither is an argument here.',
  inputSchema: { type: 'object', properties: {
    label: { type: 'string', minLength: 1, maxLength: 120 },
    username: { type: 'string', minLength: 1, maxLength: 320 },
    imapPort: port, imapSecurity: security, smtpPort: port, smtpSecurity: security,
  }, additionalProperties: false, minProperties: 1 },
  annotations: { readOnlyHint: false, consequentialHint: true, untrustedContentHint: false },
  execute: async (input) => {
    if (!owner.available()) return { status: 'failed', error: 'current_email_account_required' }
    const parsed = UpdateMailboxConnectionProgramInputSchema.safeParse(input)
    const changes = parsed.success
      ? Object.fromEntries(Object.entries(parsed.data).filter(([, value]) => value !== undefined)) as Changes : {}
    if (Object.keys(changes).length === 0) return { status: 'failed', error: 'invalid_changes' }
    try {
      const saved = await owner.save(changes)
      return { status: 'dispatched', label: saved.label, state: saved.status }
    } catch (cause) {
      return refused(cause, 'save_failed')
    }
  },
}]

import {
  MailAutomationSettingsInputSchema, MailAutomationSettingsSchema, MailSyncSettingsSchema, SetMailSyncSettingsSchema,
  UpdateMailboxConnectionProgramInputSchema, parseListedAccountId, type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  MailboxConnectionError, listMailboxConnectionsForUser, loadManageableMailboxConnection,
  mailAutomationSettings, mailSyncSettings, readEditableMailboxConnection, verifyMailboxConnection,
} from '@nessie/team-admin'
import { z } from 'zod'
import { mailboxActingMember } from '../../routes/mailbox-connections.js'
import { accountViewer } from '../../services/accounts/account-viewer.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { editMailboxConnection } from '../../services/mailbox-connection-edit.js'
import type { McpToolDefinition } from '../tool-context.js'
import { withChannelManagement } from './clients-channels.js'

/**
 * A connected email account's own settings: what its page shows when a person
 * opens it from Clients › Inbox › Accounts or from a channel. Each tool calls
 * the function that page's control calls.
 *
 * Nothing here takes a password or a mail-server host. Deciding who else may
 * use a mailbox (an agent, the team, another owner) and disconnecting one stay
 * with the person: those routes refuse a program's credential by design.
 */

const mailboxConnectionId = z.string().uuid()
  .describe('An IMAP/SMTP mailbox id from nessie_clients_mailbox_list, or mailboxConnectionId from nessie_clients_channel_get.')

const accountId = z.string().max(100)
  .describe('mailbox:<id> for an IMAP/SMTP mailbox from nessie_clients_mailbox_list, or comms:<id> for a Google or Microsoft account from nessie_clients_mailbox_connect_result_get.')

/** A mailbox refusal as a tool answer: its code, its sentence, and the per-leg diagnosis naming the server. */
const mailboxAnswer = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof MailboxConnectionError)) throw error
    throw new CommsChannelError(error.refusal === 'connection_not_found' ? 404 : 400, error.refusal.toUpperCase(),
      error.message, undefined, error.diagnosis ? { diagnosis: error.diagnosis } : undefined)
  }
}

const account = (value: unknown) => {
  const target = parseListedAccountId(accountId.parse(value))
  if (!target || (target.kind !== 'mailbox' && target.kind !== 'comms')) {
    throw new CommsChannelError(404, 'ACCOUNT_NOT_FOUND', 'That account could not be found.')
  }
  return target
}

/** The account page's own answers for a setting nobody may see, or only its manager may change. */
const settled = <T>(result: T | 'forbidden' | 'invalid' | null, refusal: { code: string; message: string }): T => {
  if (result === 'forbidden' || result === 'invalid') {
    throw new CommsChannelError(result === 'forbidden' ? 403 : 409, refusal.code, refusal.message)
  }
  if (!result) throw new CommsChannelError(404, 'ACCOUNT_NOT_FOUND', 'That account could not be found.')
  return result
}

const NOT_MANAGEABLE = {
  code: 'ACCOUNT_NOT_MANAGEABLE', message: 'Only the account owner or team manager can change this setting.',
}
const AUTOMATION_REFUSED = {
  code: 'MAIL_AUTOMATION_REFUSED',
  message: 'Choose an agent that currently has permission to use this mailbox in this team.',
}

const target = (actor: AuthorizedActionContext, connectionId: unknown) => ({
  actor: mailboxActingMember(actor),
  connectionId: mailboxConnectionId.parse(connectionId),
  organizationId: actor.tenant.organizationId,
})

export const clientsMailAccountTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_mailbox_list', title: 'List connected email accounts', effect: 'read',
    description: 'List the IMAP/SMTP email accounts you can see in this team: your own, which only you read, and the team’s shared ones. Each has its name, address, mail servers, status and the agents allowed to use it. Google and Microsoft accounts are read with nessie_clients_mailbox_connect_result_get.',
    inputSchema: {},
    run: (context) => withChannelManagement(context, 'clients_read', async (_runtime, actor) => ({
      connections: await listMailboxConnectionsForUser(context.prisma, {
        actor: mailboxActingMember(actor), organizationId: actor.tenant.organizationId,
      }),
    })),
  },
  {
    name: 'nessie_clients_mailbox_get', title: 'Read an email account’s settings', effect: 'read',
    description: 'Read the name, username, mail servers and status of an IMAP/SMTP email account you may edit: your own, a shared one you administer, or one whose Clients channel you manage. The password is never returned.',
    inputSchema: { mailboxConnectionId },
    run: (context, input) => withChannelManagement(context, 'clients_read', (_runtime, actor) =>
      mailboxAnswer(() => readEditableMailboxConnection(context.prisma, target(actor, input.mailboxConnectionId)))),
  },
  {
    name: 'nessie_clients_mailbox_update', title: 'Edit an email account', effect: 'write', openWorld: true,
    description: 'Edit a connected IMAP/SMTP email account in place: rename it (label), or change its username, ports or transport security. Send only the fields to change. Nessie signs in with the stored password to check new sign-in settings before saving them, and a rename also renames its Clients channel. The address cannot be changed. A new password, or moving the mailbox to another mail server, is done by the person in Edit on the account’s page.',
    inputSchema: { mailboxConnectionId, ...UpdateMailboxConnectionProgramInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps }, actor) => {
      const { mailboxConnectionId: id, ...fields } = input
      const changes = UpdateMailboxConnectionProgramInputSchema.parse(fields)
      if (Object.keys(changes).length === 0) {
        throw new CommsChannelError(400, 'NOTHING_TO_CHANGE', 'Send at least one field to change')
      }
      const { actor: member, connectionId } = target(actor, id)
      return mailboxAnswer(() => editMailboxConnection(deps, actor, member, connectionId, changes))
    }),
  },
  {
    name: 'nessie_clients_mailbox_test', title: 'Test an email account', effect: 'write', openWorld: true,
    description: 'Sign in to an IMAP/SMTP email account you manage with its stored password and check both receiving and sending, as Test on its page does. A rejected password marks the account as needing its password again; the person types it in Edit.',
    inputSchema: { mailboxConnectionId },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps }, actor) =>
      mailboxAnswer(async () => verifyMailboxConnection(context.prisma,
        await loadManageableMailboxConnection(context.prisma, target(actor, input.mailboxConnectionId)),
        { encryptionSecret: deps.encryptionKeyRing, sourceActor: actor }))),
  },
  {
    name: 'nessie_clients_mail_account_sync_get', title: 'Read an email account’s recovery check', effect: 'read',
    description: 'Read how often Nessie re-checks an email account for mail it was not told about: the saved interval in minutes, the default and whether you may change it. New mail still arrives at once.',
    inputSchema: { accountId },
    run: (context, input) => withChannelManagement(context, 'clients_read', async ({ deps }, actor) =>
      MailSyncSettingsSchema.parse(settled(await mailSyncSettings(context.prisma, accountViewer(actor, deps),
        account(input.accountId), undefined, actor), NOT_MANAGEABLE))),
  },
  {
    name: 'nessie_clients_mail_account_sync_set', title: 'Set an email account’s recovery check', effect: 'write',
    description: 'Set how often Nessie re-checks an email account you own or manage, from 1 to 1440 minutes, or null for the default ten. It changes no access, credential or incoming action.',
    inputSchema: { accountId, ...SetMailSyncSettingsSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', async ({ deps }, actor) =>
      MailSyncSettingsSchema.parse(settled(await mailSyncSettings(context.prisma, accountViewer(actor, deps),
        account(input.accountId), SetMailSyncSettingsSchema.parse({ pollIntervalMinutes: input.pollIntervalMinutes }),
        actor), NOT_MANAGEABLE))),
  },
  {
    name: 'nessie_clients_mail_account_actions_get', title: 'Read incoming mail actions', effect: 'read',
    description: 'Read an email account’s Incoming mail actions: the whole-mailbox action, each folder’s action with its exact folder id, and the agents that may be chosen. Use these ids with nessie_clients_mail_account_actions_set.',
    inputSchema: { accountId },
    run: (context, input) => withChannelManagement(context, 'clients_read', async ({ deps }, actor) =>
      MailAutomationSettingsSchema.parse(settled(await mailAutomationSettings(deps, accountViewer(actor, deps), actor,
        account(input.accountId)), AUTOMATION_REFUSED))),
  },
  {
    name: 'nessie_clients_mail_account_actions_set', title: 'Set incoming mail actions', effect: 'write',
    description: 'Save an email account’s Incoming mail actions for this team, replacing the whole policy: defaultAction is none or an eligible agent id, and folderActions maps exact folder ids to none, inherit or an eligible agent id. Read the current policy first. Choosing an agent wakes it on new mail; it grants no mailbox access, tool or automatic sending, and only an agent already allowed to use the mailbox can be chosen.',
    inputSchema: { accountId, ...MailAutomationSettingsInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', async ({ deps }, actor) => {
      const { accountId: id, ...settings } = input
      return MailAutomationSettingsSchema.parse(settled(await mailAutomationSettings(deps, accountViewer(actor, deps),
        actor, account(id), MailAutomationSettingsInputSchema.parse(settings)), AUTOMATION_REFUSED))
    }),
  },
]

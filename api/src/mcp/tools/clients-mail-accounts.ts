import {
  MailAutomationSettingsInputSchema, MailAutomationSettingsSchema, MailSyncSettingsSchema, SetMailSyncSettingsSchema,
  UpdateMailboxConnectionProgramInputSchema, parseListedAccountId, type AuthorizedActionContext,
} from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import { isLiveCommsTeamMember } from '@nessie/runtime'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'
import {
  CommsConnectionManagementError, MailboxConnectionError, listMailboxConnectionsForUser,
  loadManageableMailboxConnection, mailAutomationSettings, mailSyncSettings, queueOwnedCommsConnectionSync,
  readEditableMailboxConnection, verifyMailboxConnection,
} from '@nessie/team-admin'
import { z } from 'zod'
import { mailboxActingMember } from '../../routes/mailbox-connections.js'
import { accountViewer } from '../../services/accounts/account-viewer.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { editMailboxConnection } from '../../services/mailbox-connection-edit.js'
import { inheritsPersonalAccess, listGrantedMailboxes } from '../../services/mcp-agent/mailbox-grants.js'
import { mailActorOf } from '../../services/mcp-agent/mailbox-selection.js'
import { CLIENTS_UNAVAILABLE, clientsCall, type McpChannelManagement } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { withClientsPerson } from './clients-person.js'

/**
 * A connected email account's own settings: what its page shows when a person
 * opens it from Clients › Inbox › Accounts or from a channel. Each tool calls
 * the function that page's control calls.
 *
 * Nothing here takes a password or a mail-server host. Deciding who else may
 * use a mailbox (an agent, the team, another owner) and disconnecting one stay
 * with the person: those routes refuse a program's credential by design.
 *
 * **A private mailbox is a program's only once its owner selected it for that
 * program.** Clients scopes say nothing about a person's own mail: a personal
 * channel is hidden from programs, and a mailbox connected later starts outside
 * every program's selection (`docs/standards/connected-mailboxes/mcp.md`). These
 * tools would otherwise hand a program a private mailbox's address, servers,
 * folder names and message count on `clients_read` alone, so every one of them
 * asks the per-program selection first. A team's mailbox follows the team's
 * own rules.
 */

/**
 * Every tool here runs as the person with their authority prepared, the reads
 * too: the list and the settings consult live team membership, which the
 * connection actor alone cannot show in a UOA organisation, where a read
 * without it silently returned only private rows.
 */
const withAccounts = async <T>(
  context: McpToolContext,
  scope: 'clients_read' | 'clients_write',
  work: (runtime: McpChannelManagement, actor: AuthorizedActionContext) => Promise<T>,
) => {
  requireScope(context.scopes, scope)
  const runtime = context.clients?.channelManagement
  if (!runtime) return CLIENTS_UNAVAILABLE
  return clientsCall(() => withClientsPerson(context, (actor) => work(runtime, actor)))
}

const notFound = () => new CommsChannelError(404, 'ACCOUNT_NOT_FOUND',
  'That account could not be found. A private mailbox is available to a program only after its owner selects it '
  + 'for that program under Your settings › Security › Nessie MCP.')

/** The private sources this program was given: `mailbox:<id>` and `gmail:<id>`. */
export const selectedPrivateSources = async (context: McpToolContext): Promise<Set<string>> =>
  new Set((await listGrantedMailboxes(context.prisma, context.actorContext))
    .filter((mailbox) => mailbox.scope === 'personal').map((mailbox) => `${mailbox.source}:${mailbox.accountId}`))

/** Refuse a private IMAP/SMTP mailbox the program was not given; a team's mailbox is not this question. */
const requireSelectedMailbox = async (context: McpToolContext, connectionId: string): Promise<void> => {
  const mailbox = await context.prisma.mailboxConnection.findFirst({
    select: { ownerUserId: true },
    where: { id: connectionId, organizationId: context.actorContext.tenant.organizationId },
  })
  if (mailbox?.ownerUserId && !(await selectedPrivateSources(context)).has(`mailbox:${connectionId}`)) throw notFound()
}

/** Microsoft supports account settings, but has no Mail reader or explicit mailbox grants. */
export const inheritedMicrosoftAccounts = async (context: McpToolContext, id?: string): Promise<string[]> => {
  const actor = context.actorContext
  const member = mailActorOf(actor)
  if (!inheritsPersonalAccess(actor) || !member || !await isLiveCommsTeamMember(context.prisma, member)) return []
  const connections = await context.prisma.commsConnection.findMany({
    where: { ...(id ? { id } : {}), organizationId: member.organizationId, teamId: member.teamId,
      ownerUserId: member.userId, provider: 'microsoft', status: 'active', transferredAt: null },
    select: { id: true, grantedScopes: true, disabledCapabilities: true },
  })
  return connections.filter(connection => Array.isArray(connection.grantedScopes)
    && microsoftCapabilityIsGranted('mail.read', connection.grantedScopes.filter(
      (scope): scope is string => typeof scope === 'string'))
    && !(Array.isArray(connection.disabledCapabilities) && connection.disabledCapabilities.includes('mail.read')))
    .map(connection => connection.id)
}

const requireSelectedAccount = async (context: McpToolContext, target: { id: string; kind: string }): Promise<void> => {
  if (target.kind === 'mailbox') return requireSelectedMailbox(context, target.id)
  if ((await selectedPrivateSources(context)).has(`gmail:${target.id}`)
    || (await inheritedMicrosoftAccounts(context, target.id)).length > 0) return
  throw notFound()
}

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
    description: 'List the IMAP/SMTP email accounts available here: the team’s shared ones you can see, and your own private ones that you selected for this program under Your settings › Security › Nessie MCP. Each has its name, address, mail servers, status and the agents allowed to use it. Google and Microsoft accounts are read with nessie_clients_mailbox_connect_result_get.',
    inputSchema: {},
    run: (context) => withAccounts(context, 'clients_read', async (_runtime, actor) => {
      const selected = await selectedPrivateSources(context)
      const connections = await listMailboxConnectionsForUser(context.prisma, {
        actor: mailboxActingMember(actor), organizationId: actor.tenant.organizationId,
      })
      return { connections: connections.filter((connection) =>
        connection.ownerUserId === null || selected.has(`mailbox:${connection.id}`)) }
    }),
  },
  {
    name: 'nessie_clients_mailbox_get', title: 'Read an email account’s settings', effect: 'read',
    description: 'Read the name, username, mail servers and status of an IMAP/SMTP email account you may edit: your own once selected for this program, a shared one you administer, or one whose Clients channel you manage. canChangeServers and canChangeUsername say whether its servers and username may be changed by you at all. The password is never returned.',
    inputSchema: { mailboxConnectionId },
    run: (context, input) => withAccounts(context, 'clients_read', async (_runtime, actor) => {
      const edit = target(actor, input.mailboxConnectionId)
      await requireSelectedMailbox(context, edit.connectionId)
      return mailboxAnswer(() => readEditableMailboxConnection(context.prisma, edit))
    }),
  },
  {
    name: 'nessie_clients_mailbox_update', title: 'Edit an email account', effect: 'write', openWorld: true,
    description: 'Edit a connected IMAP/SMTP email account in place: rename it (label), or change its username, ports or transport security. Send only the fields to change. Nessie signs in with the stored password to check new sign-in settings before saving them, and a rename also renames its Clients channel. The address cannot be changed. A shared mailbox’s servers and username change only for an owner or admin; nessie_clients_mailbox_get says what you may change. A new password, or moving the mailbox to another mail server, is done by the person in Edit on the account’s page.',
    inputSchema: { mailboxConnectionId, ...UpdateMailboxConnectionProgramInputSchema.shape },
    run: (context, input) => withAccounts(context, 'clients_write', async ({ deps }, actor) => {
      const { mailboxConnectionId: id, ...fields } = input
      const changes = UpdateMailboxConnectionProgramInputSchema.parse(fields)
      if (Object.keys(changes).length === 0) {
        throw new CommsChannelError(400, 'NOTHING_TO_CHANGE', 'Send at least one field to change')
      }
      const { actor: member, connectionId } = target(actor, id)
      await requireSelectedMailbox(context, connectionId)
      return mailboxAnswer(() => editMailboxConnection(deps, actor, member, connectionId, changes))
    }),
  },
  {
    name: 'nessie_clients_mailbox_test', title: 'Test an email account', effect: 'write', openWorld: true,
    description: 'Sign in to an IMAP/SMTP email account with its stored password and check both receiving and sending, as Test on its page does: your own account once selected for this program, or a shared one you administer as an owner or admin. An address connected for Clients only is checked from its channel, with nessie_clients_channel_sync. A rejected password marks the account as needing its password again; the person types it in Edit.',
    inputSchema: { mailboxConnectionId },
    run: (context, input) => withAccounts(context, 'clients_write', async ({ deps }, actor) => {
      const test = target(actor, input.mailboxConnectionId)
      await requireSelectedMailbox(context, test.connectionId)
      return mailboxAnswer(async () => verifyMailboxConnection(context.prisma,
        await loadManageableMailboxConnection(context.prisma, test),
        { encryptionSecret: deps.encryptionKeyRing, sourceActor: actor }))
    }),
  },
  {
    name: 'nessie_clients_mail_account_resync', title: 'Sync a provider mail account again', effect: 'write',
    description: 'Queue Sync again for a Google or Microsoft mail account available to this program. Pass comms:<id> from nessie_clients_mailbox_connect_result_get. If the account needs reauthorization, the owner uses Sign in again on the account page.',
    inputSchema: { accountId },
    run: (context, input) => withAccounts(context, 'clients_write', async (_runtime, actor) => {
      const selected = account(input.accountId)
      if (selected.kind !== 'comms') {
        throw new CommsChannelError(409, 'NOT_A_PROVIDER_ACCOUNT',
          'Sync again is for Google or Microsoft accounts. Check an IMAP/SMTP account with nessie_clients_mailbox_test.')
      }
      await requireSelectedAccount(context, selected)
      try {
        await queueOwnedCommsConnectionSync(context.prisma, {
          connectionId: selected.id, organizationId: actor.tenant.organizationId,
          teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
        })
      } catch (error) {
        if (!(error instanceof CommsConnectionManagementError)) throw error
        throw new CommsChannelError(error.code === 'CONNECTION_NOT_FOUND' ? 404 : 409,
          error.code === 'CONNECTION_NOT_FOUND' ? 'ACCOUNT_NOT_FOUND' : error.code, error.message)
      }
      return { queued: true }
    }),
  },
  {
    name: 'nessie_clients_mail_account_sync_get', title: 'Read an email account’s recovery check', effect: 'read',
    description: 'Read how often Nessie re-checks an email account for mail it was not told about: the saved interval in minutes, the default and whether you may change it. New mail still arrives at once.',
    inputSchema: { accountId },
    run: (context, input) => withAccounts(context, 'clients_read', async ({ deps }, actor) => {
      const selected = account(input.accountId)
      await requireSelectedAccount(context, selected)
      return MailSyncSettingsSchema.parse(settled(await mailSyncSettings(context.prisma, accountViewer(actor, deps),
        selected, undefined, actor), NOT_MANAGEABLE))
    }),
  },
  {
    name: 'nessie_clients_mail_account_sync_set', title: 'Set an email account’s recovery check', effect: 'write',
    description: 'Set how often Nessie re-checks an email account you own or manage, from 1 to 1440 minutes, or null for the default ten. It changes no access, credential or incoming action.',
    inputSchema: { accountId, ...SetMailSyncSettingsSchema.shape },
    run: (context, input) => withAccounts(context, 'clients_write', async ({ deps }, actor) => {
      const selected = account(input.accountId)
      await requireSelectedAccount(context, selected)
      return MailSyncSettingsSchema.parse(settled(await mailSyncSettings(context.prisma, accountViewer(actor, deps),
        selected, SetMailSyncSettingsSchema.parse({ pollIntervalMinutes: input.pollIntervalMinutes }),
        actor), NOT_MANAGEABLE))
    }),
  },
  {
    name: 'nessie_clients_mail_account_actions_get', title: 'Read incoming mail actions', effect: 'read',
    description: 'Read an email account’s Incoming mail actions: the whole-mailbox action, each folder’s action with its exact folder id, and the agents that may be chosen. Use these ids with nessie_clients_mail_account_actions_set.',
    inputSchema: { accountId },
    run: (context, input) => withAccounts(context, 'clients_read', async ({ deps }, actor) => {
      const selected = account(input.accountId)
      await requireSelectedAccount(context, selected)
      return MailAutomationSettingsSchema.parse(settled(await mailAutomationSettings(deps,
        accountViewer(actor, deps), actor, selected), AUTOMATION_REFUSED))
    }),
  },
  {
    name: 'nessie_clients_mail_account_actions_set', title: 'Set incoming mail actions', effect: 'write',
    description: 'Save an email account’s Incoming mail actions for this team, replacing the whole policy: defaultAction is none or an eligible agent id, and folderActions maps exact folder ids to none, inherit or an eligible agent id. Read the current policy first. Choosing an agent wakes it on new mail; it grants no mailbox access, tool or automatic sending, and only an agent already allowed to use the mailbox can be chosen.',
    inputSchema: { accountId, ...MailAutomationSettingsInputSchema.shape },
    run: (context, input) => withAccounts(context, 'clients_write', async ({ deps }, actor) => {
      const { accountId: id, ...settings } = input
      const selected = account(id)
      await requireSelectedAccount(context, selected)
      return MailAutomationSettingsSchema.parse(settled(await mailAutomationSettings(deps, accountViewer(actor, deps),
        actor, selected, MailAutomationSettingsInputSchema.parse(settings)), AUTOMATION_REFUSED))
    }),
  },
]

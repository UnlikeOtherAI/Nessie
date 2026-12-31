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
import { mailboxActingMember } from '../../services/mailbox-acting-member.js'
import { accountViewer } from '../../services/accounts/account-viewer.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { editMailboxConnection } from '../../services/mailbox-connection-edit.js'
import { listGrantedMailboxes, listPersonMailboxes } from '../../services/mcp-agent/mailbox-grants.js'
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
 * Private account settings require a current mailbox grant or inherited
 * access. Team mailbox settings follow the team's existing account rules.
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

export const inheritsMailboxAccess = (context: McpToolContext): boolean =>
  context.mcpAccessInheritanceEnabled === true
  && context.scopes.includes('mail_read')

/** The private sources this program was given: `mailbox:<id>` and `gmail:<id>`. */
export const selectedPrivateSources = async (context: McpToolContext): Promise<Set<string>> =>
  new Set(context.scopes.includes('mail_read') ? (await (context.holderId
    ? listPersonMailboxes(context.prisma, context.actorContext, context.holderId)
    : listGrantedMailboxes(context.prisma, context.actorContext, inheritsMailboxAccess(context))))
    .filter((mailbox) => mailbox.scope === 'personal').map((mailbox) => `${mailbox.source}:${mailbox.accountId}`) : [])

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
  if (!inheritsMailboxAccess(context) || !member || !await isLiveCommsTeamMember(context.prisma, member)) return []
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
  .describe('mailbox:<id> for an IMAP/SMTP mailbox from nessie_clients_mailbox_list, or comms:<id> for a Google or Microsoft account from nessie_clients_channel_connect_get.')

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

const MailAccountModeSchema = z.enum(['settings', 'sync', 'actions'])
const MailAccountActionSchema = z.enum(['test', 'resync'])

export const clientsMailAccountTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_mailbox_list', title: 'List connected email accounts', effect: 'read',
    description: 'List the IMAP/SMTP email accounts available here: the team’s shared ones you can see, and your own private ones selected for this program. Google and Microsoft accounts are read with nessie_clients_channel_connect_get.',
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
    name: 'nessie_clients_mail_account_get', title: 'Read an email account’s settings, sync or actions', effect: 'read',
    description: 'Read a connected email account: `mode` settings (IMAP/SMTP servers, username and status; pass `mailboxConnectionId`), '
      + 'sync (recovery poll interval in minutes; pass `accountId` mailbox:<id> or comms:<id>), or actions (incoming mail automation policy and eligible agents; pass `accountId`).',
    inputSchema: {
      mode: MailAccountModeSchema,
      mailboxConnectionId: mailboxConnectionId.optional(),
      accountId: accountId.optional(),
    },
    run: (context, input) => withAccounts(context, 'clients_read', async ({ deps }, actor) => {
      const mode = MailAccountModeSchema.parse(input.mode)
      if (mode === 'settings') {
        const edit = target(actor, input.mailboxConnectionId)
        await requireSelectedMailbox(context, edit.connectionId)
        return mailboxAnswer(() => readEditableMailboxConnection(context.prisma, edit))
      }
      const selected = account(input.accountId)
      await requireSelectedAccount(context, selected)
      if (mode === 'sync') {
        return MailSyncSettingsSchema.parse(settled(await mailSyncSettings(context.prisma, accountViewer(actor, deps),
          selected, undefined, actor), NOT_MANAGEABLE))
      }
      return MailAutomationSettingsSchema.parse(settled(await mailAutomationSettings(deps,
        accountViewer(actor, deps), actor, selected), AUTOMATION_REFUSED))
    }),
  },
  {
    name: 'nessie_clients_mail_account_update', title: 'Update an email account’s settings, sync or actions', effect: 'write', openWorld: true,
    description: 'Update a connected email account: `mode` settings (edit IMAP/SMTP label, username, ports or security with `mailboxConnectionId`), '
      + 'sync (set `pollIntervalMinutes` 1..1440 or null with `accountId`), or actions (replace `defaultAction` and `folderActions` with `accountId`).',
    inputSchema: {
      mode: MailAccountModeSchema,
      mailboxConnectionId: mailboxConnectionId.optional(),
      accountId: accountId.optional(),
      ...UpdateMailboxConnectionProgramInputSchema.shape,
      pollIntervalMinutes: SetMailSyncSettingsSchema.shape.pollIntervalMinutes.optional(),
      defaultAction: MailAutomationSettingsInputSchema.shape.defaultAction.optional(),
      folderActions: MailAutomationSettingsInputSchema.shape.folderActions.optional(),
    },
    run: (context, input) => withAccounts(context, 'clients_write', async ({ deps }, actor) => {
      const mode = MailAccountModeSchema.parse(input.mode)
      if (mode === 'settings') {
        const changes = UpdateMailboxConnectionProgramInputSchema.strip().parse(input)
        if (Object.keys(changes).length === 0) {
          throw new CommsChannelError(400, 'NOTHING_TO_CHANGE', 'Send at least one field to change')
        }
        const { actor: member, connectionId } = target(actor, input.mailboxConnectionId)
        await requireSelectedMailbox(context, connectionId)
        return mailboxAnswer(() => editMailboxConnection(deps, actor, member, connectionId, changes))
      }
      const selected = account(input.accountId)
      await requireSelectedAccount(context, selected)
      if (mode === 'sync') {
        return MailSyncSettingsSchema.parse(settled(await mailSyncSettings(context.prisma, accountViewer(actor, deps),
          selected, SetMailSyncSettingsSchema.parse({ pollIntervalMinutes: input.pollIntervalMinutes }),
          actor), NOT_MANAGEABLE))
      }
      // A routing trigger placed or retargeted is announced to its agent DM's list.
      const writeDeps = { ...deps, ...(context.realtime ? { realtime: context.realtime } : {}) }
      return MailAutomationSettingsSchema.parse(settled(await mailAutomationSettings(writeDeps,
        accountViewer(actor, deps), actor, selected, MailAutomationSettingsInputSchema.parse({
          defaultAction: input.defaultAction, folderActions: input.folderActions,
        })), AUTOMATION_REFUSED))
    }),
  },
  {
    name: 'nessie_clients_mail_account_action', title: 'Test or resync a connected email account', effect: 'write', openWorld: true,
    description: 'Run a check on a connected email account: `action` test (sign in to an IMAP/SMTP mailbox with `mailboxConnectionId` to verify receiving and sending) '
      + 'or resync (queue Sync again for a Google or Microsoft account with `accountId` comms:<id>).',
    inputSchema: {
      action: MailAccountActionSchema,
      mailboxConnectionId: mailboxConnectionId.optional(),
      accountId: accountId.optional(),
    },
    run: (context, input) => withAccounts(context, 'clients_write', async ({ deps }, actor) => {
      const action = MailAccountActionSchema.parse(input.action)
      if (action === 'test') {
        const test = target(actor, input.mailboxConnectionId)
        await requireSelectedMailbox(context, test.connectionId)
        return mailboxAnswer(async () => verifyMailboxConnection(context.prisma,
          await loadManageableMailboxConnection(context.prisma, test),
          { encryptionSecret: deps.encryptionKeyRing, sourceActor: actor }))
      }
      const selected = account(input.accountId)
      if (selected.kind !== 'comms') {
        throw new CommsChannelError(409, 'NOT_A_PROVIDER_ACCOUNT',
          'Sync again is for Google or Microsoft accounts. Check an IMAP/SMTP account with action test.')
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
]

import { Prisma } from '@prisma/client'
import { writeAuditEntry } from '@nessie/db'
import { UpdateMailboxConnectionProgramInputSchema } from '@nessie/schemas'
import {
  deleteMailboxConnection,
  disconnectOwnedCommsConnection,
  listManageableMailboxConnectionsForUser,
  listOwnedCommsConnections,
  loadOwnedCommsConnection,
  loadManageableMailboxConnection,
  queueOwnedCommsConnectionSync,
  setMailboxAgentAccess,
  updateMailboxConnection,
  verifyMailboxConnection,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember, resolveLiveActingMember, type ActingMember } from './access.js'
import { recordPrivateMailRead } from './mail-presentation-access.js'
import { formatSection } from './tool-output.js'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'

type EmailAccountKind = 'provider' | 'mailbox'

const requireUuid = (value: unknown, field: string): string => {
  if (
    typeof value !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value)
  ) {
    throw new Error(`${field} must be the UUID returned by email_account_list.`)
  }
  return value
}

const requireAccountKind = (value: unknown): EmailAccountKind => {
  if (value !== 'provider' && value !== 'mailbox') {
    throw new Error('accountKind must be "provider" or "mailbox".')
  }
  return value
}

const encryptionSecret = () => resolveWorkerAtRestKeyRing()

const providerLabel = (provider: string): string =>
  provider === 'google' ? 'Google' : provider === 'microsoft' ? 'Microsoft' : provider

const assertEmailProvider = (provider: string): void => {
  if (provider !== 'google' && provider !== 'microsoft') {
    throw new Error('That provider connection is not an email account.')
  }
}

const audit = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  input: {
    action: string
    metadata: Record<string, unknown>
    resourceId: string
    resourceType: string
  },
): Promise<void> => {
  try {
    await writeAuditEntry(context.prisma, {
      action: input.action,
      actorId: member.userId,
      actorType: 'user',
      channelId: context.channel.id,
      metadata: {
        ...input.metadata,
        delegatedByAgentId: context.agentId,
        runId: context.run.id,
      } as Prisma.InputJsonValue,
      organizationId: member.organizationId,
      outcome: 'success',
      projectId: member.actorContext.tenant.projectId ?? null,
      requestId: member.actorContext.actionContext.requestId,
      resourceId: input.resourceId,
      resourceType: input.resourceType,
      teamId: member.actorContext.tenant.teamId ?? null,
    })
  } catch {
    console.error('[email-accounts] Failed to emit lifecycle audit event')
  }
}

const accountRef = (args: Record<string, unknown>): {
  accountId: string
  accountKind: EmailAccountKind
} => ({
  accountId: requireUuid(args.accountId, 'accountId'),
  accountKind: requireAccountKind(args.accountKind),
})

export const runEmailAccountListTool = async (
  context: BuiltinToolRuntimeContext,
): Promise<ToolExecutionResult> => {
  const member = await resolveActingMember(context)
  // Even an empty inventory is information about this person's accounts.
  context.consumedSources?.add({ scopeId: member.userId, scopeType: 'user' })
  const [providerConnections, mailboxes] = await Promise.all([
    listOwnedCommsConnections(context.prisma, {
      organizationId: member.organizationId,
      teamId: member.teamId,
      userId: member.userId,
    }),
    listManageableMailboxConnectionsForUser(context.prisma, {
      actor: { role: member.role, teamId: member.teamId, userId: member.userId },
      organizationId: member.organizationId,
    }),
  ])
  const providerLines = providerConnections
    .filter(({ connection }) => connection.provider !== 'slack')
    .map(({ connection, resourceCount, syncedResourceCount }) => [
      `- ${providerLabel(connection.provider)} | ${connection.externalUserId}`,
      `  status=${connection.status} | accountKind=provider | accountId=${connection.id}`,
      `  selected folders=${syncedResourceCount}/${resourceCount}`,
      connection.lastSuccessfulSyncAt
        ? `  last successful sync=${connection.lastSuccessfulSyncAt.toISOString()}`
        : '  last successful sync=not yet',
    ].join('\n'))
  const mailboxLines = mailboxes.map((mailbox) => [
    `- ${mailbox.label} | ${mailbox.address}`,
    `  scope=${mailbox.scope} | status=${mailbox.status} | accountKind=mailbox | accountId=${mailbox.id}`,
    `  agents with access=${mailbox.agentIds.join(', ') || 'none'}`,
    mailbox.statusReason ? `  status detail=${mailbox.statusReason}` : null,
  ].filter((line): line is string => line !== null).join('\n'))
  const output = [
    formatSection('Provider accounts', providerLines),
    formatSection('IMAP/SMTP mailboxes', mailboxLines),
  ].filter(Boolean).join('\n\n') || 'No email accounts are connected.'
  return {
    inputSummary: 'manageable email accounts',
    outputPreview: output,
    toolName: 'email_account_list',
  }
}

export const runEmailAccountCheckTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await resolveActingMember(context)
  const ref = accountRef(args)
  if (ref.accountKind === 'provider') {
    const connection = await loadOwnedCommsConnection(context.prisma, {
      connectionId: ref.accountId,
      organizationId: member.organizationId,
      teamId: member.teamId,
      userId: member.userId,
    })
    assertEmailProvider(connection.provider)
    const result = await queueOwnedCommsConnectionSync(context.prisma, {
      connectionId: ref.accountId,
      organizationId: member.organizationId,
      teamId: member.teamId,
      userId: member.userId,
    })
    return {
      inputSummary: `accountKind=provider accountId=${ref.accountId}`,
      outputPreview:
        `Queued a ${result.phase} sync for ${providerLabel(result.connection.provider)} `
        + `account ${result.connection.externalUserId}.`,
      toolName: 'email_account_check',
    }
  }

  const connection = await loadManageableMailboxConnection(context.prisma, {
    actor: { role: member.role, teamId: member.teamId, userId: member.userId },
    connectionId: ref.accountId,
    organizationId: member.organizationId,
  })
  const result = await verifyMailboxConnection(context.prisma, connection, {
    encryptionSecret: encryptionSecret(),
  })
  return {
    inputSummary: `accountKind=mailbox accountId=${ref.accountId}`,
    outputPreview: result.ok
      ? `${connection.address}: ${result.detail}`
      : `${connection.address}: check failed — ${result.detail}`,
    toolName: 'email_account_check',
  }
}

export const runEmailAccountDisconnectTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await resolveActingMember(context)
  const ref = accountRef(args)
  if (ref.accountKind === 'provider') {
    const connection = await loadOwnedCommsConnection(context.prisma, {
      connectionId: ref.accountId,
      organizationId: member.organizationId,
      teamId: member.teamId,
      userId: member.userId,
    })
    assertEmailProvider(connection.provider)
    const disconnected = await disconnectOwnedCommsConnection(context.prisma, {
      connectionId: ref.accountId,
      encryptionSecret: encryptionSecret(),
      organizationId: member.organizationId,
      teamId: member.teamId,
      userId: member.userId,
    })
    await audit(context, member, {
      action: 'comms.connection.disconnected',
      metadata: { provider: disconnected.provider },
      resourceId: disconnected.connectionId,
      resourceType: 'comms_connection',
    })
    return {
      inputSummary: `accountKind=provider accountId=${ref.accountId}`,
      outputPreview: `Disconnected the ${providerLabel(disconnected.provider)} email account.`,
      toolName: 'email_account_disconnect',
    }
  }

  const connection = await loadManageableMailboxConnection(context.prisma, {
    actor: { role: member.role, teamId: member.teamId, userId: member.userId },
    connectionId: ref.accountId,
    organizationId: member.organizationId,
  })
  await deleteMailboxConnection(context.prisma, connection)
  await audit(context, member, {
    action: 'mailbox.connection.deleted',
    metadata: { address: connection.address },
    resourceId: connection.id,
    resourceType: 'mailbox_connection',
  })
  return {
    inputSummary: `accountKind=mailbox accountId=${ref.accountId}`,
    outputPreview: `Disconnected ${connection.address}.`,
    toolName: 'email_account_disconnect',
  }
}

export const runEmailAccountAgentAccessTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await resolveActingMember(context)
  const connectionId = requireUuid(args.accountId, 'accountId')
  const agentId = requireUuid(args.agentId, 'agentId')
  if (typeof args.allowed !== 'boolean') {
    throw new Error('allowed must be true or false.')
  }
  const connection = await loadManageableMailboxConnection(context.prisma, {
    actor: { role: member.role, teamId: member.teamId, userId: member.userId },
    connectionId,
    organizationId: member.organizationId,
  })
  await setMailboxAgentAccess(context.prisma, {
    actorContext: member.actorContext, teamId: member.teamId,
    agentId,
    allowed: args.allowed,
    connectionId,
    grantedByUserId: member.userId,
    organizationId: member.organizationId,
  })
  await audit(context, member, {
    action: args.allowed ? 'mailbox.access.granted' : 'mailbox.access.revoked',
    metadata: { agentId },
    resourceId: connectionId,
    resourceType: 'mailbox_connection',
  })
  return {
    inputSummary: `accountId=${connectionId} agentId=${agentId} allowed=${args.allowed}`,
    outputPreview:
      `${args.allowed ? 'Granted' : 'Revoked'} agent ${agentId} `
      + `${args.allowed ? 'access to' : 'access from'} ${connection.address}. `
      + 'Mailbox tool grants remain a separate setting.',
    toolName: 'email_account_agent_access',
  }
}

/**
 * The mailbox's Edit, by conversation: the same function the account page and
 * the Clients channel call. Arguments were parsed strictly before this runs, so
 * no password, address or mail server can arrive; a new password, or a move to
 * another server, is the person's own step in the form the result points to.
 */
export const runEmailAccountUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await resolveLiveActingMember(context)
  const { accountId, ...fields } = args
  const changes = UpdateMailboxConnectionProgramInputSchema.parse(fields)
  const changed = Object.keys(changes).sort()
  const connection = await updateMailboxConnection(context.prisma, {
    ...changes,
    actor: { role: member.role, sourceActor: member.actorContext, teamId: member.teamId, userId: member.userId },
    connectionId: requireUuid(accountId, 'accountId'),
    organizationId: member.organizationId,
  }, { encryptionSecret: encryptionSecret() })
  await audit(context, member, {
    action: 'mailbox.connection.updated',
    metadata: { address: connection.address, changed },
    resourceId: connection.id,
    resourceType: 'mailbox_connection',
  })
  const channel = connection.scope === 'team' ? await context.prisma.commsEndpoint.findUnique({
    select: { id: true }, where: { mailboxConnectionId: connection.id },
  }) : null
  // A private mailbox's settings stay its owner's: what the run learned here is not the room's.
  if (connection.scope === 'user') recordPrivateMailRead(context, member.userId)
  // Where the person opens Edit to type a new password or move the mailbox to another server:
  // its Clients channel, its own account page, or the Clients accounts list when it has neither.
  const settingsUrl = channel ? `/comms/accounts/${channel.id}`
    : connection.scope === 'user' ? `/settings/accounts/mailbox:${connection.id}`
      : member.role === 'owner' || member.role === 'admin' ? `/admin/email-addresses/mailbox:${connection.id}`
        : '/comms/accounts'
  return {
    inputSummary: `accountId=${connection.id} changed=${changed.join(',')}`,
    // What was asked for and what it became; the rest of the account's settings are on its page.
    outputPreview: JSON.stringify({
      accountId: connection.id, address: connection.address, changed, label: connection.label,
      settingsUrl, status: connection.status,
    }),
    toolName: 'email_account_update',
  }
}

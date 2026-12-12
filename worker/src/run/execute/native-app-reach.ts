import { BUILTIN_TOOL_DEFINITIONS, type ToolCatalog } from '@nessie/runtime'
import { type AuthorizedActionContext } from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'
import {
  allowedGmailConnectionIdsForAgent,
  CommsCredentialCoordinatorError, listReachableMailboxes, selectUserGoogleConnection, selectUserMicrosoftConnection,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { effectiveUserIdOfActor, resolveRunTeamId } from '../pa-tools/access.js'
import { runHasSocialReach } from '../social-comment-reach.js'
import type { RunContext } from './types.js'

const MICROSOFT_MAIL_CAPABILITIES = new Set(['mail.read', 'mail.write', 'mail.send'])
const toStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** Read the same account selectors as dispatch; never open credentials or call a provider. */
export const hasNativeAppReach = async (prisma: PrismaClient, input: {
  context: RunContext; actorContext: AuthorizedActionContext; catalog: Pick<ToolCatalog, 'hasOperation'>
}): Promise<boolean> => {
  const { context, actorContext, catalog } = input
  const tools = BUILTIN_TOOL_DEFINITIONS.filter(tool => catalog.hasOperation(tool.id))
  const userId = effectiveUserIdOfActor(actorContext)
  const organizationId = context.channel.organizationId
  const teamId = resolveRunTeamId({ channel: context.channel, actorContext })
  if (userId) {
    for (const capabilityId of new Set(tools.flatMap(tool => tool.googleCapability ? [tool.googleCapability] : []))) {
      try {
        await selectUserGoogleConnection(prisma, {
          gmailAgentId: context.agent.id, organizationId, teamId, userId, capabilityId,
          requiredScopes: getGoogleCapability(capabilityId).scopes })
        return true
      } catch (error) {
        if (!(error instanceof CommsCredentialCoordinatorError)) throw error
        // Several entitled accounts still mean some access; dispatch asks which one.
        if (error.code === 'AMBIGUOUS_ACCOUNT') return true
        if (error.code === 'CONNECTION_NOT_FOUND') break
      }
    }
    const microsoftCapabilities = new Set(
      tools.flatMap(tool => tool.microsoftCapability ? [tool.microsoftCapability] : []),
    )
    let allowedMailboxConnectionIds: string[] | null = null
    for (const capabilityId of microsoftCapabilities) {
      if (MICROSOFT_MAIL_CAPABILITIES.has(capabilityId)) {
        allowedMailboxConnectionIds ??= await allowedGmailConnectionIdsForAgent(prisma, {
          agentId: context.agent.id,
          ownerUserId: userId,
        })
        if (allowedMailboxConnectionIds.length === 0) continue
        const connections = await prisma.commsConnection.findMany({
          where: {
            id: { in: allowedMailboxConnectionIds },
            organizationId,
            ownerUserId: userId,
            teamId,
            provider: 'microsoft',
            status: 'active',
          },
          select: { disabledCapabilities: true, grantedScopes: true },
        })
        if (connections.some((row) =>
          !toStringList(row.disabledCapabilities).includes(capabilityId)
          && microsoftCapabilityIsGranted(capabilityId, toStringList(row.grantedScopes)))) {
          return true
        }
        continue
      }
      try {
        await selectUserMicrosoftConnection(prisma, { organizationId, teamId, userId, capabilityId })
        return true
      } catch (error) {
        if (!(error instanceof CommsCredentialCoordinatorError)) throw error
        if (error.code === 'AMBIGUOUS_ACCOUNT') return true
        if (error.code === 'CONNECTION_NOT_FOUND') break
      }
    }
  }
  if ([
    'mailbox_accounts_list',
    'mailbox_folders_list',
    'mailbox_search',
    'mailbox_read',
    'mailbox_attachment_read',
    'mailbox_attachment_save',
    'mailbox_mark_read',
    'mailbox_organise',
    'mailbox_send',
    'mailbox_compose',
  ].some(id => catalog.hasOperation(id))) {
    const mailboxes = await listReachableMailboxes(prisma, {
      organizationId, agentId: context.agent.id, effectiveUserId: userId,
    })
    if (mailboxes.some(mailbox => (mailbox.basis.scopeType === 'user' && mailbox.basis.scopeId === userId)
      || (mailbox.basis.scopeType === 'team' && mailbox.basis.scopeId === teamId))) return true
  }
  return tools.some(tool => tool.category === 'social') && runHasSocialReach(prisma, {
    actorContext, agentId: context.agent.id, organizationId, teamId,
  })
}

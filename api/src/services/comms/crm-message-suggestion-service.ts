import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { CommsCrmSuggestionListResponseSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { teamScope } from '@nessie/team-admin'

import type { RouteDeps } from '../../routes/types.js'
import { CrmSuggestionDecisionError } from './crm-message-suggestion-decisions.js'
import { enqueueConversationSuggestionReviews, listConversationSuggestions,
  suggestionConversation } from './crm-message-suggestions.js'
import { createCrmAuthorityAccess } from './crm-records/access.js'
import { createCrmRelationService } from './crm-records/relations.js'
import { createCrmRecordService } from './crm-records/service.js'
import { deepCrmConnectionFor } from './customer-provider-resolution.js'

type SuggestionLogger = { warn: (fields: { error: unknown }, message: string) => void }

export const createCrmMessageSuggestionDeps = (deps: RouteDeps, logger: SuggestionLogger) => {
  const crmDeps = { prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps), encryptionKeyRing: deps.encryptionKeyRing }
  const crm = createCrmRecordService(crmDeps)
  const profile = { relations: createCrmRelationService(crmDeps), access: createCrmAuthorityAccess(crmDeps) }
  return {
    prisma: deps.prisma, crm, profile, logger,
    publish: async (row: { organizationId: string; teamId: string; conversationId: string }) => {
      await deps.realtimeHub.publishWs([teamScope(row.organizationId, row.teamId)], {
        event: 'comms.updated', data: { conversationId: row.conversationId },
      }).catch((error: unknown) => logger.warn({ error }, 'CRM suggestion update broadcast failed'))
    },
  }
}

export const readCrmMessageSuggestions = async (
  { prisma, crm, profile, logger }: ReturnType<typeof createCrmMessageSuggestionDeps>,
  actor: AuthorizedActionContext, conversationId: string, retry?: { messageId?: string | undefined },
) => {
  const scope = await suggestionConversation(prisma, actor, conversationId)
  if (!scope) throw new CrmSuggestionDecisionError(404, 'NOT_FOUND', 'Conversation not found')
  const enqueue = () => enqueueConversationSuggestionReviews(prisma, actor, crm, profile,
    conversationId, scope.teamId, Boolean(retry), retry?.messageId)
  const reviewStatus = retry ? await enqueue() : await enqueue().catch((error: unknown) => {
    logger.warn({ error }, 'CRM message review could not be queued')
    return 'deferred' as const
  })
  return CommsCrmSuggestionListResponseSchema.parse({
    suggestions: await listConversationSuggestions(prisma, actor, crm, conversationId, scope.teamId),
    reviewStatus,
  })
}

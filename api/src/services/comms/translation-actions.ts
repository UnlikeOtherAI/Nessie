import {
  CommsConversationTranslationStateSchema,
  CommsTranslationResultSchema,
  CommsTranslationSettingsSchema,
  type AuthorizedActionContext,
  type TranslateCommsMessageInput,
  type TranslateCommsReplyInput,
  type UpdateCommsContactLanguagePolicy,
  type UpdateCommsConversationTranslationState,
  type UpdateCommsTranslationSettings,
} from '@nessie/schemas'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { listModelTierOffers, resolveSelectedTeamManagement } from '@nessie/team-admin'

import { createModelTierSources } from '../../routes/model-tier-sources.js'
import type { RouteDeps } from '../../routes/types.js'
import { emitAuditEvent } from '../audit.js'
import { loadCommsConversationAccess } from './access.js'
import { updateContactLanguagePolicy } from './contacts/language-policy.js'
import {
  CommsTranslationError,
  conversationTranslationState,
  translateCommsMessage,
  translateCommsReply,
} from './translation.js'
import { readTranslationSettings, writeTranslationSettings } from './translation-settings.js'

type TranslationDeps = Pick<RouteDeps, 'prisma' | 'config' | 'ledgerIdentity' | 'realtimeHub' | 'uoaAssuranceResolver'>
type TranslationLogger = Parameters<typeof translateCommsMessage>[1]['logger']

export const createCommsTranslationActions = (deps: TranslationDeps, logger: TranslationLogger) => {
  const { prisma } = deps
  const { planSourcesFor } = createModelTierSources(deps)
  const offersFor = (actor: AuthorizedActionContext, teamId: string) => async () =>
    (await listModelTierOffers(prisma, {
      ...planSourcesFor(actor), organizationId: actor.tenant.organizationId, teamId,
    })).tiers

  const teamForConversation = async (
    actor: AuthorizedActionContext,
    conversationId: string,
    requireReply = false,
  ): Promise<string> => {
    const access = await loadCommsConversationAccess(prisma, actor, conversationId)
    if (!access || (requireReply && !access.permissions.canReply)) {
      throw new CommsTranslationError(404, 'NOT_FOUND', 'Conversation not found.')
    }
    const teamIds = [...new Set(access.conversation.streams.map(({ stream }) => stream.endpoint.teamId))]
    if (teamIds.length !== 1 || teamIds[0] !== actor.tenant.teamId) {
      throw new CommsTranslationError(409, 'TRANSLATION_TEAM_MISMATCH',
        'This conversation does not belong to one selected team.')
    }
    return teamIds[0]!
  }

  return {
    async readSettings(actor: AuthorizedActionContext) {
      const management = await resolveSelectedTeamManagement(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      return CommsTranslationSettingsSchema.parse(await readTranslationSettings(prisma, {
        canManage: management.canManageTeam,
        offers: offersFor(actor, management.teamId),
        teamId: management.teamId,
      }))
    },
    async updateSettings(actor: AuthorizedActionContext, body: UpdateCommsTranslationSettings) {
      const management = await resolveSelectedTeamManagement(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      if (!management.canManageTeam) {
        throw new CommsTranslationError(403, 'FORBIDDEN', 'Team administrator access is required.')
      }
      const settings = await writeTranslationSettings(prisma, {
        actorId: actor.actor.actorId,
        body,
        offers: offersFor(actor, management.teamId),
        teamId: management.teamId,
      })
      await emitAuditEvent(prisma, {
        actorContext: actor,
        action: 'comms.translation.settings_updated',
        resourceType: 'comms_translation_policy',
        resourceId: management.teamId,
        outcome: 'success',
        metadata: { enabled: settings.enabled, modelTier: settings.modelTier },
      })
      return CommsTranslationSettingsSchema.parse(settings)
    },
    setContactPolicy(actor: AuthorizedActionContext, contactId: string, body: UpdateCommsContactLanguagePolicy) {
      return updateContactLanguagePolicy(deps, logger, actor, contactId, body)
    },
    async setConversation(
      actor: AuthorizedActionContext, conversationId: string, body: UpdateCommsConversationTranslationState,
    ) {
      const teamId = await teamForConversation(actor, conversationId)
      const userId = actor.actor.actorId
      const receiptKey = {
        scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CONV_TRANSLATION_PREF,
        scopeId: conversationId,
        operationKey: userId,
      }
      await prisma.operationReceipt.upsert({
        where: { scopeKind_scopeId_operationKey: receiptKey },
        create: { ...receiptKey, status: body.mode, inputHash: body.targetLanguage ?? null },
        update: { status: body.mode, inputHash: body.targetLanguage ?? null },
      })
      return CommsConversationTranslationStateSchema.parse(
        await conversationTranslationState(prisma, { conversationId, teamId, userId }),
      )
    },
    async translateMessage(
      actor: AuthorizedActionContext, conversationId: string, messageId: string, body: TranslateCommsMessageInput,
    ) {
      return CommsTranslationResultSchema.parse(await translateCommsMessage(prisma, {
        actor,
        config: deps.config.model,
        ledgerIdentity: deps.ledgerIdentity,
        logger,
        conversationId,
        messageId,
        targetLanguage: body.targetLanguage,
        teamId: await teamForConversation(actor, conversationId),
      }))
    },
    async translateReply(actor: AuthorizedActionContext, conversationId: string, body: TranslateCommsReplyInput) {
      return CommsTranslationResultSchema.parse(await translateCommsReply(prisma, {
        actor,
        body: body.body,
        config: deps.config.model,
        ledgerIdentity: deps.ledgerIdentity,
        logger,
        targetLanguage: body.targetLanguage,
        teamId: await teamForConversation(actor, conversationId, true),
      }))
    },
  }
}

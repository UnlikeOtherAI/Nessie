import {
  CommsAccountAttentionSchema,
  CommsConversationCountsSchema,
  CommsConversationStageCountsSchema,
  CommsOverviewLifecycleSchema,
  CommsOverviewQueueQuerySchema,
  CommsOverviewQueueSchema,
  CommsOverviewStagesSchema,
  CommsOverviewTeamSchema,
  CommsOverviewTrendQuerySchema,
  CommsOverviewTrendSchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { countCommsAccountAttention } from '../../services/comms/account-attention.js'
import { loadContactLabels } from '../../services/comms/contacts/read.js'
import { countOpenCommsConversations } from '../../services/comms/conversation-query.js'
import { countOpenCommsConversationsByStage } from '../../services/comms/conversation-stages.js'
import { loadCommsOverviewQueue, loadCommsOverviewTeam } from '../../services/comms/overview.js'
import { isValidTimeZone, loadCommsOverviewTrend } from '../../services/comms/overview-trend.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, clientsScope } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

const sections = z.enum(['queue', 'team', 'trend', 'lifecycle', 'stages', 'counts', 'stage_counts', 'account_attention'])
const queueInput = CommsOverviewQueueQuerySchema.omit({ teamId: true })
const trendInput = CommsOverviewTrendQuerySchema.omit({ teamId: true })

export const clientsOverviewTools = (): McpToolDefinition[] => [{
  name: 'nessie_clients_overview_get', title: 'Read the Clients dashboard', effect: 'read', openWorld: true,
  description: 'Read one section of the Clients dashboard or Inbox menu in the selected team. '
    + 'Use tab and page for queue, or days (7, 14, or 30) and an IANA time zone (tz) for trend.',
  inputSchema: {
    section: sections,
    tab: queueInput.shape.tab.optional(),
    page: queueInput.shape.page.optional(),
    days: trendInput.shape.days.optional(),
    tz: trendInput.shape.tz.optional(),
  },
  run: async (context, input) => {
    requireScope(context.scopes, 'clients_read')
    const section = sections.parse(input.section)
    if ((section !== 'queue' && (input.tab !== undefined || input.page !== undefined))
      || (section !== 'trend' && (input.days !== undefined || input.tz !== undefined))) {
      return { code: 'VALIDATION_ERROR', error: 'Use tab and page with queue, and days and tz with trend.' }
    }
    const { actorContext: actor, clients, personDisplays, prisma } = context
    if (!clients) return CLIENTS_UNAVAILABLE
    const contacts = {
      ...clients.contacts, personDisplays,
      sourceAuthority: {
        humanAuthority: context.humanAuthority,
        assuranceResolver: clients.outbox?.uoaAssuranceResolver,
      },
    }
    return clientsCall(async () => {
      const scope = await clientsScope(prisma, actor)
      const teamId = scope?.teamIds[0]
      if (!scope || !teamId) return NOT_IN_CLIENTS
      switch (section) {
        case 'queue': {
          if (!personDisplays) return CLIENTS_UNAVAILABLE
          const query = queueInput.parse({ tab: input.tab, page: input.page })
          return CommsOverviewQueueSchema.parse(await loadCommsOverviewQueue(prisma, scope, { ...query, teamId },
            (contactIds) => loadContactLabels(contacts, actor, contactIds), { actor, personDisplays }))
        }
        case 'team':
          return CommsOverviewTeamSchema.parse(
            await loadCommsOverviewTeam(prisma, actor, scope, teamId, clients.outbox?.uoaIdentityDirectory))
        case 'trend': {
          const query = trendInput.safeParse({ days: input.days, tz: input.tz })
          if (!query.success || !isValidTimeZone(query.data.tz)) {
            return { code: 'VALIDATION_ERROR', error: 'Choose 7, 14 or 30 days and a valid IANA time zone.' }
          }
          return CommsOverviewTrendSchema.parse(await loadCommsOverviewTrend(prisma, scope,
            { days: query.data.days, timeZone: query.data.tz, teamId }))
        }
        case 'lifecycle':
          return clients.lifecycle
            ? CommsOverviewLifecycleSchema.parse(await clients.lifecycle(actor, actor.actionContext.requestId, teamId))
            : CLIENTS_UNAVAILABLE
        case 'stages':
          return CommsOverviewStagesSchema.parse(await clients.stages(actor, actor.actionContext.requestId, teamId))
        case 'counts':
          return CommsConversationCountsSchema.parse(await countOpenCommsConversations(prisma, scope, teamId))
        case 'stage_counts':
          return CommsConversationStageCountsSchema.parse(
            await countOpenCommsConversationsByStage(contacts, actor, scope, teamId))
        case 'account_attention':
          return CommsAccountAttentionSchema.parse(await countCommsAccountAttention(prisma, actor))
      }
    })
  },
}]

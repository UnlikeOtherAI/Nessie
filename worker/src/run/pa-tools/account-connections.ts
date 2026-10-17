import { listCloudBrowserConnectionMetadata } from '@nessie/browser-cloud'
import { listUserSubscriptions, requireSubscriptionAdapter, subscriptionProviderDisplayName, readSubscriptionModels } from '@nessie/model-subscriptions'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'

/** The same entitled metadata reads as Settings, with no credential resolver. */
export const runAccountConnectionsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown> = {},
): Promise<ToolExecutionResult> => {
  const { area } = z.object({ area: z.enum(['browser', 'model_plans', 'all']).default('all') }).parse(input)
  if (context.run.interactive !== true || context.actorContext.actor.actorType !== 'user') {
    throw new Error('Connected accounts can only be checked on the requesting person\'s live turn.')
  }
  const member = await resolveActingMember(context)
  if (member.userId !== context.actorContext.actor.actorId) {
    throw new Error('Connected accounts must be checked for the person making this request.')
  }
  // Even an empty personal inventory is information about this person.
  context.consumedSources?.add({ scopeId: member.userId, scopeType: 'user' })
  const [browsers, plans] = await Promise.allSettled([
    area === 'model_plans' ? Promise.resolve(null) : listCloudBrowserConnectionMetadata(context.prisma, {
      organizationId: member.organizationId, teamId: member.teamId, userId: member.userId,
      uoaIdentity: member.actorContext.actionContext.uoaIdentity,
    }),
    area === 'browser' ? Promise.resolve(null) : listUserSubscriptions({ prisma: context.prisma, secretStore: null }, {
      organizationId: member.organizationId,
      userId: member.userId,
      activeOnly: false,
      ...(member.actorContext.actionContext.uoaIdentity
        ? { uoaIdentity: member.actorContext.actionContext.uoaIdentity } : {}),
    }),
  ])
  const browserLines = browsers.status === 'rejected'
    ? ['Browserbase connections could not be read. Their presence is unknown.']
    : browsers.value === null ? [] : browsers.value.length === 0
      ? ['No Browserbase connection is visible to this person in this organisation.']
      : browsers.value.map((row) =>
          `- Browserbase: scope=${row.scope}; status=${row.status}`
          + (row.healthReason ? `; problem=${row.healthReason}` : '')
          + (row.teamId ? `; teamId=${row.teamId}` : ''))
  const planLines = plans.status === 'rejected'
    ? ['Personal model subscriptions could not be read. Their presence is unknown.']
    : plans.value === null ? [] : plans.value.length === 0
      ? ['No personal model subscription is linked in this organisation.']
      : await Promise.all(plans.value.map(async (row) => {
          const displayName = subscriptionProviderDisplayName(row.provider)
      ?? requireSubscriptionAdapter(row.provider).displayName
          const catalog = row.status === 'active' ? await readSubscriptionModels({
            prisma: context.prisma, secretStore: context.subscriptionSecrets ?? null,
          }, { subscriptionId: row.id, organizationId: member.organizationId,
            expectedOwnerUserId: member.userId,
            ...(member.actorContext.actionContext.uoaIdentity
              ? { uoaIdentity: member.actorContext.actionContext.uoaIdentity } : {}) }) : null
          return `- ${displayName}: status=${row.status}; health=${row.healthReason}; `
            + `modelSubscriptionId=${row.id}; provider=subscription/${row.provider}; `
            + `models=${catalog ? catalog.models.map((model) => `${model.model} (${model.availability ?? 'unverified'}${
              model.contextWindowTokens ? `; context=${model.contextWindowTokens}` : ''})`).join(', ') : 'not checked'}`
            + (catalog?.error ? `; discovery=${catalog.error}` : '')
        }))
  return {
    inputSummary: `area=${area}`,
    outputPreview: [
      'Connected accounts for the requesting person in this organisation:',
      ...browserLines,
      ...planLines,
      ...(area !== 'browser' ? ['A personal model plan can run an ordinary agent its subscriber owns, '
        + 'after they choose it; Nessie-managed agents keep their managed model.'] : []),
      ...(browsers.status === 'fulfilled' && browsers.value && !browsers.value.some((row) => row.status === 'active')
        ? ['Browserbase setup or repair: [personal account](/settings/accounts?tab=browsers), '
          + '[company and team accounts](/admin/connections). '
          + 'A key saved only in Secrets is not a Browserbase connection.'] : []),
      ...(plans.status === 'fulfilled' && plans.value && !plans.value.some((row) => row.status === 'active')
        ? ['Model plan setup or repair: [Connected accounts](/settings/accounts?tab=ai).'] : []),
    ].join('\n'),
    toolName: 'account_connections_list',
  }
}

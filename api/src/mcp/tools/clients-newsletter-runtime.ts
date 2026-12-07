import { prepareActorHumanAuthority, FileTooLargeError, QuotaExceededError } from '@nessie/runtime'
import type { NewsletterScope } from '@nessie/team-admin'
import { z } from 'zod'

import { UoaAvatarUnavailableError } from '../../services/uoa-avatar.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope, type McpClientsRuntime } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext } from '../tool-context.js'

export const CampaignIdSchema = z.string().uuid().describe('A campaign id from nessie_newsletter_campaign_list.')

/** Rebuild bound-team roles from the current person's admission, retaining its receipt for service checks. */
export const marketingActor = async (context: McpToolContext) => {
  const actor = context.actorContext
  if (actor.actor.actorType !== 'user') return null
  if (!actor.actionContext.uoaIdentity && !actor.actionContext.uoaTeamRoles) return actor
  if (!context.humanAuthority) throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
  const { decision, actorContext } = await prepareActorHumanAuthority(context.humanAuthority, actor, { fresh: true })
  if (decision.status === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa' || !actorContext) return null
  return {
    ...actorContext,
    actor: { ...actorContext.actor, roles: [decision.entitlements.organizationRole] },
    actionContext: { ...actorContext.actionContext, uoaTeamRoles: { ...decision.entitlements.teamRoles } },
  }
}

export type MarketingNewsletterScope = NewsletterScope & { actorContext: McpToolContext['actorContext'] }

export const withNewsletter = async <T>(
  context: McpToolContext,
  required: 'clients_read' | 'clients_write' | 'clients_send',
  work: (scope: MarketingNewsletterScope) => Promise<T>,
) => {
  requireScope(context.scopes, required)
  return clientsCall(async () => {
    const actor = await marketingActor(context)
    const team = actor && await newsletterScope(context.prisma, actor)
    if (!team || !actor) return NOT_IN_CLIENTS
    try {
      return await work({ ...team, actorContext: actor })
    } catch (error) {
      if (error instanceof z.ZodError) {
        return { code: 'VALIDATION_ERROR', error: error.issues[0]?.message ?? 'Invalid newsletter input.' }
      }
      if (error instanceof QuotaExceededError) return { code: 'STORAGE_QUOTA_EXCEEDED', error: error.message }
      if (error instanceof FileTooLargeError) return { code: 'FILE_TOO_LARGE', error: error.message }
      if (error instanceof UoaAvatarUnavailableError) {
        return { code: 'UOA_AVATAR_UNAVAILABLE', error: 'The team logo could not be read; try again' }
      }
      throw error
    }
  })
}

export const withNewsletterRuntime = <T>(
  context: McpToolContext,
  required: 'clients_read' | 'clients_write' | 'clients_send',
  work: (scope: MarketingNewsletterScope, runtime: NonNullable<McpClientsRuntime['newsletter']>) => Promise<T>,
) => withNewsletter(context, required, async (scope) => {
  const runtime = context.clients?.newsletter
  return runtime ? work(scope, runtime) : CLIENTS_UNAVAILABLE
})

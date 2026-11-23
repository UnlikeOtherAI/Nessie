import { FileTooLargeError, QuotaExceededError } from '@nessie/runtime'
import type { NewsletterScope } from '@nessie/team-admin'
import { z } from 'zod'

import { UoaAvatarUnavailableError } from '../../services/uoa-avatar.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope, type McpClientsRuntime } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext } from '../tool-context.js'

export const CampaignIdSchema = z.string().uuid().describe('A campaign id from nessie_newsletter_campaign_list.')

export const withNewsletter = async <T>(
  context: McpToolContext,
  required: 'clients_read' | 'clients_write' | 'clients_send',
  work: (scope: NewsletterScope) => Promise<T>,
) => {
  requireScope(context.scopes, required)
  return clientsCall(async () => {
    const team = await newsletterScope(context.prisma, context.actorContext)
    if (!team) return NOT_IN_CLIENTS
    try {
      return await work({ ...team, actorContext: context.actorContext })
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
  work: (scope: NewsletterScope, runtime: NonNullable<McpClientsRuntime['newsletter']>) => Promise<T>,
) => withNewsletter(context, required, async (scope) => {
  const runtime = context.clients?.newsletter
  return runtime ? work(scope, runtime) : CLIENTS_UNAVAILABLE
})

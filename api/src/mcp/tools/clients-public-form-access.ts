import type { AgentAccessScope } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { NewsletterError } from '@nessie/team-admin'

import { PublicOriginConfigError, toPublicOrigin } from '../../lib/public-origin.js'
import type { ContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, clientsRefusal, newsletterScope } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import { marketingActor, type MarketingNewsletterScope } from './clients-newsletter-runtime.js'
import type { McpToolContext } from '../tool-context.js'

export const withPublicFormScope = async <T>(
  context: McpToolContext,
  permission: AgentAccessScope,
  work: (scope: MarketingNewsletterScope) => Promise<T>,
) => {
  requireScope(context.scopes, permission)
  return clientsCall(async () => {
    const actor = await marketingActor(context)
    const scope = actor && await newsletterScope(context.prisma, actor)
    return scope && actor ? work({ ...scope, actorContext: actor }) : NOT_IN_CLIENTS
  })
}

/** The mailbox reader consumes current human authority on UOA teams. */
export const withPublicFormSettings = <T>(
  context: McpToolContext,
  work: (contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: MarketingNewsletterScope) => Promise<T>,
) => withPublicFormScope(context, 'clients_write', async (scope) => {
  const contacts = context.clients?.contacts
  if (!contacts) return CLIENTS_UNAVAILABLE
  return work(contacts, scope.actorContext, scope)
})

export const publicFormOrigins = (context: McpToolContext) => {
  const { admin, api } = context.publicFormOrigins ?? {}
  const adminOrigin = admin && toPublicOrigin(admin)
  if (!adminOrigin || !api) {
    throw new PublicOriginConfigError('Configure NESSIE_ADMIN_PUBLIC_URL to link to forms.')
  }
  return { admin: adminOrigin, api }
}

export const updatePublicForm = async <T>(context: McpToolContext, update: () => Promise<T>) => {
  try {
    return await update()
  } catch (error) {
    if (!(error instanceof NewsletterError) || error.code !== 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED') throw error
    const { admin } = publicFormOrigins(context)
    return {
      ...clientsRefusal(error),
      challengeSetupUrl: new URL('/comms/newsletter?tab=settings', admin).href,
    }
  }
}

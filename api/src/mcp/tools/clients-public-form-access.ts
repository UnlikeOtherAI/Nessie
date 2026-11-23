import type { AgentAccessScope } from '@prisma/client'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { NewsletterError, type NewsletterScope } from '@nessie/team-admin'

import { PublicOriginConfigError, toPublicOrigin } from '../../lib/public-origin.js'
import type { ContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, clientsRefusal, newsletterScope } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext } from '../tool-context.js'

export const withPublicFormScope = async <T>(
  context: McpToolContext,
  permission: AgentAccessScope,
  work: (scope: NewsletterScope) => Promise<T>,
) => {
  requireScope(context.scopes, permission)
  return clientsCall(async () => {
    const scope = await newsletterScope(context.prisma, context.actorContext)
    return scope ? work({ ...scope, actorContext: context.actorContext }) : NOT_IN_CLIENTS
  })
}

/** The mailbox reader consumes current human authority on UOA teams. */
export const withPublicFormSettings = <T>(
  context: McpToolContext,
  checksMailbox: boolean,
  work: (contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope) => Promise<T>,
) => withPublicFormScope(context, 'clients_write', async (scope) => {
  const contacts = context.clients?.contacts
  if (!contacts) return CLIENTS_UNAVAILABLE
  const actor = context.actorContext
  if (!checksMailbox || !actor.actionContext.uoaIdentity) return work(contacts, actor, scope)
  const prepared = context.humanAuthority && await prepareActorHumanAuthority(context.humanAuthority, actor)
  if (prepared?.decision.status === 'unavailable') {
    return { code: 'AUTHORIZATION_UNAVAILABLE', error: 'Your team access could not be verified. Please retry.' }
  }
  if (!prepared?.actorContext) return NOT_IN_CLIENTS
  return work(contacts, prepared.actorContext, { ...scope, actorContext: prepared.actorContext })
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

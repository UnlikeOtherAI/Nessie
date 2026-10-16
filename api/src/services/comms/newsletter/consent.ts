import type {
  AuthorizedActionContext,
  NewsletterConsent,
  NewsletterConsentUpdate,
  NewsletterRecordStanding,
} from '@nessie/schemas'
import {
  newsletterRecordAddress,
  NewsletterError,
  readNewsletterRecordStanding,
  type NewsletterScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import type { ContactServiceDeps } from '../contacts/deps.js'
import { contactCrmProvider, contactViewer } from '../contacts/record-reader.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { CustomerProviderError, type CustomerProvider } from '../customer-provider.js'

/**
 * A person's marketing consent on their record page (docs/standards/newsletter.md
 * → "Consent"). It is the CRM's fact, read and set as the colleague looking,
 * so the CRM's own visibility and policy decide; nothing of it is kept here.
 */

/** The team's CRM as this person reads it, or null when the team has none they may read. */
const crmFor = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope,
): Promise<CustomerProvider | null> => {
  const authority = (await listVisibleCustomerAuthorities(contacts.prisma, actor))
    .find((row) => row.teamId === scope.teamId)
  return authority ? contactCrmProvider(contacts, authority, contactViewer(actor)) : null
}

/** What the CRM holds for the record, read now, never from a cache; null when the CRM could not say. */
const readConsent = async (provider: CustomerProvider | null, recordId: string): Promise<NewsletterConsent | null> => {
  if (!provider) return null
  try {
    const record = await provider.get(recordId)
    return record ? record.marketingConsent ?? { at: null, source: null, state: 'not_confirmed' } : null
  } catch (error) {
    if (error instanceof CustomerProviderError) return null
    throw error
  }
}

/** The record's standing in the team's newsletters, with its consent as the CRM holds it for this person. */
export const readRecordStanding = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope, recordId: string,
): Promise<NewsletterRecordStanding> => {
  let provider: CustomerProvider | null = null
  try {
    provider = await crmFor(contacts, actor, scope)
  } catch (error) {
    // A CRM that cannot be reached says nothing of consent; the rest of the standing is Nessie's own.
    if (!(error instanceof CustomerProviderError)) throw error
  }
  return readNewsletterRecordStanding(contacts.prisma, scope, recordId, await readConsent(provider, recordId))
}

/**
 * A colleague records consent as themselves: `confirmed` with where it came
 * from, or `declined` or `not_confirmed`. The CRM keys consent by address, so
 * a record with no address has nowhere to hold it.
 */
export const setRecordConsent = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope, recordId: string,
  update: NewsletterConsentUpdate, now: Date = new Date(),
): Promise<NewsletterRecordStanding> => {
  const provider = await crmFor(contacts, actor, scope)
  if (!provider) throw new NewsletterError('NOT_FOUND', 'Record not found')
  if (!provider.setConsent) throw new CustomerProviderError('UNAVAILABLE', 'This CRM cannot hold marketing consent.')
  const record = await provider.get(recordId)
  if (!record) throw new NewsletterError('NOT_FOUND', 'Record not found')
  const email = newsletterRecordAddress(record.emails)
  if (!email) throw new NewsletterError('VALIDATION_ERROR', 'This record has no email address to hold consent under')
  await provider.setConsent({
    at: now.toISOString(), email, reason: update.reason?.trim() || null, recordId, state: update.state,
  })
  // The state is the decision; the reason is the colleague's own words and stays in the CRM.
  await emitAuditEvent(contacts.prisma, {
    action: 'comms.newsletter.consent_updated',
    actorContext: actor,
    metadata: { reasonGiven: Boolean(update.reason?.trim()), state: update.state, teamId: scope.teamId },
    outcome: 'success',
    resourceId: recordId,
    resourceType: 'crm_record',
  })
  return readNewsletterRecordStanding(contacts.prisma, scope, recordId, await readConsent(provider, recordId))
}

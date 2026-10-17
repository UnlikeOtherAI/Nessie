import type { AuthorizedActionContext, NewsletterAudience } from '@nessie/schemas'
import {
  beginNewsletterAudience,
  commitNewsletterAudienceStep,
  loadNewsletterCampaign,
  newsletterAudienceIsCurrent,
  newsletterAudienceProgress,
  newsletterAudienceView,
  newsletterConsentSkip,
  newsletterRecordAddress,
  nextNewsletterAudienceStep,
  NewsletterError,
  type NewsletterAudienceOutcome,
  type NewsletterScope,
} from '@nessie/team-admin'

import type { ContactServiceDeps } from '../contacts/deps.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { CustomerProviderError } from '../customer-provider.js'

/**
 * Working out who a campaign goes to (docs/standards/newsletter.md → "The
 * people are the CRM's"). The list's members are CRM records by reference, so
 * each is read from the CRM here, as the person asking, through the reader the
 * Contacts pages use. That is why this lives in the API: DeepCRM answers a
 * person, and only a request has one.
 *
 * A request reads for a few seconds and answers how far it got; the caller
 * asks again until the audience is `ready`. Every step is written before the
 * next is read, so a request cut short loses nothing.
 */

export type NewsletterAudienceLimits = {
  /** How long one request keeps reading before it answers. */
  budgetMs: number
  /** Unopened recipients of the original copied a step; nothing is read for them. */
  copy: number
  /** List members read from the CRM a step. */
  read: number
}

/** Under the eight seconds a person waits for one answer, with room for the last step to finish. */
export const NEWSLETTER_AUDIENCE_LIMITS: NewsletterAudienceLimits = { budgetMs: 5_000, copy: 500, read: 16 }

export type NewsletterAudienceDeps = {
  contacts: ContactServiceDeps
  limits?: Partial<NewsletterAudienceLimits>
  now?: () => number
}

export const resolveNewsletterAudience = async (
  deps: NewsletterAudienceDeps,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  campaignId: string,
  restart: boolean,
): Promise<NewsletterAudience> => {
  const { prisma, records } = deps.contacts
  const limits = { ...NEWSLETTER_AUDIENCE_LIMITS, ...deps.limits }
  const now = deps.now ?? Date.now
  const deadline = now() + limits.budgetMs
  // Only members under the team's current CRM are people (docs/standards/comms-contact-lists.md).
  const authority = (await listVisibleCustomerAuthorities(prisma, actor)).find((row) => row.teamId === scope.teamId)
  let campaign = await loadNewsletterCampaign(prisma, scope, campaignId)
  if (campaign.status !== 'draft') {
    throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft has an audience to work out')
  }
  const known = newsletterAudienceProgress(campaign)
  // An audience read as somebody else, under a CRM the team has left, or of a list somebody has
  // joined or left since it was finished, is not what this person would send to now.
  if (restart || campaign.audienceState === 'none' || !known
    || known.byUserId !== scope.userId || known.authorityId !== (authority?.id ?? null)
    || (campaign.audienceState === 'ready' && !await newsletterAudienceIsCurrent(prisma, campaign, known))) {
    campaign = await beginNewsletterAudience(prisma, scope, campaignId, authority?.id ?? null)
  }

  while (campaign.status === 'draft' && campaign.audienceState === 'resolving') {
    const progress = newsletterAudienceProgress(campaign)
    // Somebody else started it over as themselves; this request's reading is no longer wanted.
    if (!progress || progress.byUserId !== scope.userId) break
    const step = await nextNewsletterAudienceStep(prisma, campaign, progress, limits)
    const outcome: NewsletterAudienceOutcome = {
      candidates: [], declined: 0, looked: 0, next: null, noEmail: 0, notConfirmed: 0, unreadable: 0,
    }
    if (step.kind === 'copy') {
      Object.assign(outcome, { candidates: step.candidates, looked: step.candidates.length, next: step.next })
    } else if (step.kind === 'read') {
      if (!authority) break
      const recordIds = step.members.map((member) => member.providerRecordId)
      const reads = await records.read(actor, authority, recordIds)
      for (const recordId of recordIds) {
        const read = reads.get(recordId)
        // A CRM that cannot be reached is not a list of people nobody may see: stop here and say so,
        // with everything read so far already written.
        if (!read || read.status === 'unavailable') {
          throw new CustomerProviderError(read?.reason ?? 'UNAVAILABLE', 'The CRM could not be read')
        }
        const email = read.status === 'ready' ? newsletterRecordAddress(read.record.emails) : null
        // Somebody who declined marketing is not written to, whatever list they are on; on a list
        // that requires consent, nobody is until they confirmed it.
        const skip = read.status === 'ready'
          ? newsletterConsentSkip(read.record.marketingConsent ?? null, step.consentRequired) : null
        if (read.status !== 'ready') outcome.unreadable += 1
        else if (skip) outcome[skip] += 1
        else if (!email) outcome.noEmail += 1
        else {
          outcome.candidates.push({
            authorityId: authority.id, email, name: read.record.displayName, providerRecordId: recordId,
          })
        }
      }
      Object.assign(outcome, { looked: recordIds.length, next: step.next })
    }
    // When another request wrote this step first, nothing is written here and the
    // campaign comes back where that request left it; the next turn reads on from there.
    campaign = await commitNewsletterAudienceStep(
      prisma, scope, campaignId, { after: progress.after, phase: progress.phase }, outcome,
    )
    if (now() >= deadline) break
  }
  return newsletterAudienceView(campaign)
}

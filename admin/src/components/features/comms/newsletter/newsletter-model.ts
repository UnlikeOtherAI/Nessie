import {
  newsletterDelivered,
  type NewsletterCampaignCounts,
  type NewsletterCampaignSummary,
  type NewsletterRecipientFilter,
  type NewsletterResendAudience,
  type NewsletterSkipped,
  type NewsletterSubscriberAlertPreference,
  type NewsletterSubscriberAlertPreferenceUpdate,
} from '@nessie/schemas'

/**
 * What the Newsletter pages work out from the contract's own types
 * (`@nessie/schemas` `newsletter.ts`), kept pure so the pages, the fixture and
 * the tests read the same answer. Nothing here is fetched and nothing here is
 * a person: a campaign's numbers are its `counts`, and every rate is a share
 * of the emails that were delivered.
 */

/** One campaign's page: its setup until it goes, its report after. */
export const newsletterCampaignPath = (id: string): string => `/comms/newsletter/campaigns/${encodeURIComponent(id)}`

/** Admin › Email addresses, where the team's mailboxes are connected: the door a campaign with no sender points at. */
export const EMAIL_ADDRESSES_PATH = '/admin/email-addresses'

/** Keep a valid sender across delivery changes. Never switch an active message to the assistant on a cadence edit. */
export const subscriberAlertUpdate = (
  saved: NewsletterSubscriberAlertPreference,
  change: Partial<Pick<NewsletterSubscriberAlertPreferenceUpdate, 'agentId' | 'cadence' | 'channel'>>,
  timezone: string,
): NewsletterSubscriberAlertPreferenceUpdate => {
  const dropUnavailable = saved.agentUnavailable && (change.channel !== undefined || saved.channel !== 'notification')
  return {
    agentId: dropUnavailable ? null : saved.agentId,
    cadence: saved.cadence, channel: saved.channel, timezone, ...change,
  }
}

/** The home's strip: everything, or one state. Sending shows under Sent. */
export const CAMPAIGN_FILTERS = ['all', 'draft', 'scheduled', 'sent'] as const
export type CampaignFilter = (typeof CAMPAIGN_FILTERS)[number]

export const rate = (part: number, whole: number): number => (whole > 0 ? part / whole : 0)

export const unsubscribedCount = (counts: NewsletterCampaignCounts): number =>
  counts.unsubscribedAll + counts.unsubscribedList

export const openRate = (counts: NewsletterCampaignCounts): number => rate(counts.opened, newsletterDelivered(counts))
export const clickRate = (counts: NewsletterCampaignCounts): number => rate(counts.clicked, newsletterDelivered(counts))
export const unsubscribeRate = (counts: NewsletterCampaignCounts): number =>
  rate(unsubscribedCount(counts), newsletterDelivered(counts))

/** The one rate that is not of delivered: of the emails a mail server took, how many came back. */
export const bounceRate = (counts: NewsletterCampaignCounts): number => rate(counts.bounced, counts.sent)

/** The people who got the email and did not open it. */
export const unopenedCount = (counts: NewsletterCampaignCounts): number =>
  Math.max(0, newsletterDelivered(counts) - counts.opened)

/**
 * A campaign's numbers once it has gone out. One still going out has no rates
 * yet: its zeros would read as a disaster.
 */
export const settledCounts = (
  campaign: Pick<NewsletterCampaignSummary, 'counts' | 'status'>,
): NewsletterCampaignCounts | null => (campaign.status === 'sent' ? campaign.counts : null)

export const matchesFilter = (campaign: Pick<NewsletterCampaignSummary, 'status'>, filter: CampaignFilter): boolean =>
  filter === 'all' ? true : filter === 'sent' ? campaign.status === 'sent' || campaign.status === 'sending'
    : campaign.status === filter

// The home's search and order are the contract's own, so an agent's list reads the same way.
export {
  newsletterCampaignMatches as matchesSearch,
  newsletterCampaignMoment as campaignMoment,
  sortNewsletterCampaigns as sortCampaigns,
} from '@nessie/schemas'

/** The select shows its first option when campaigns arrive. A later refresh must not replace a choice silently. */
export const pastCampaignChoice = (campaigns: readonly NewsletterCampaignSummary[], pickedId: string) => {
  const id = campaigns.find((row) => row.id === pickedId)?.id ?? campaigns[0]?.id ?? ''
  return { id, missing: Boolean(pickedId) && pickedId !== id }
}

/** How many people a resend's ticked choices would reach, before the audience is worked out. */
export const resendCount = (
  audience: NewsletterResendAudience,
  choice: { newPeople: boolean; unopened: boolean },
): number => (choice.newPeople ? audience.newPeople : 0) + (choice.unopened ? audience.unopened : 0)

/** The whole send's count per recipients filter, which the strip shows while the table holds one page. */
export const recipientFilterCounts = (counts: NewsletterCampaignCounts): Record<NewsletterRecipientFilter, number> => ({
  all: counts.recipients,
  bounced: counts.bounced,
  clicked: counts.clicked,
  opened: counts.opened,
  unopened: unopenedCount(counts),
  unsubscribed: unsubscribedCount(counts),
})

/** The sent campaigns' average, the baseline a single campaign is judged against. One number, on every screen. */
export const averageRates = (
  campaigns: ReadonlyArray<Pick<NewsletterCampaignSummary, 'counts' | 'status'>>,
): { click: number; open: number; unsubscribe: number } => {
  const sent = campaigns.flatMap((campaign) => {
    const counts = settledCounts(campaign)
    return counts && newsletterDelivered(counts) > 0 ? [counts] : []
  })
  const mean = (pick: (counts: NewsletterCampaignCounts) => number) =>
    (sent.length ? sent.reduce((sum, counts) => sum + pick(counts), 0) / sent.length : 0)
  return { click: mean(clickRate), open: mean(openRate), unsubscribe: mean(unsubscribeRate) }
}

/** Clearly above or below the team's own average: a fifth either way; anything closer is typical. */
export const compareToAverage = (value: number, average: number): 'above' | 'below' | 'typical' => {
  if (average <= 0) return 'typical'
  const ratio = value / average
  return ratio >= 1.2 ? 'above' : ratio <= 0.8 ? 'below' : 'typical'
}

/** Why list members are left out, in the order a person meets the reasons: their own choice first. */
export const SKIP_REASONS = ['unsubscribed', 'declined', 'bounced', 'noEmail', 'unreadable', 'duplicate'] as const
export type SkipReason = (typeof SKIP_REASONS)[number]

export const skippedTotal = (skipped: NewsletterSkipped): number =>
  SKIP_REASONS.reduce((sum, reason) => sum + skipped[reason], 0)

/** The reasons that left somebody out, each with how many; a reason nobody met is not listed. */
export const skippedReasons = (skipped: NewsletterSkipped): Array<{ count: number; reason: SkipReason }> =>
  SKIP_REASONS.flatMap((reason) => (skipped[reason] > 0 ? [{ count: skipped[reason], reason }] : []))

/** How far a campaign that is going out has got, as a share of the people it is going to. */
export const sendingShare = (counts: NewsletterCampaignCounts): number =>
  Math.min(1, rate(counts.sent + counts.failed, counts.recipients))

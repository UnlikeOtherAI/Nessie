import type { EmailDocument } from './email-blocks'

/**
 * What the Newsletter section works with, kept pure so the pages, the fixture
 * and the tests read the same answer (docs/plans/2026-10-13-newsletter-campaigns-ui.md).
 *
 * A campaign is one email sent once to one list. A contact, their subscription
 * and what they opened or clicked are the CRM's facts; this model only names
 * a contact by id so a recipient row can open the contact's page.
 */

export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'sending', 'sent'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]

/** The home's strip: everything, or one state. Sending shows under Sent. */
export const CAMPAIGN_FILTERS = ['all', 'draft', 'scheduled', 'sent'] as const
export type CampaignFilter = (typeof CAMPAIGN_FILTERS)[number]

/** Why a person left, as the public page asks it; `null` when they did not say. */
export const UNSUBSCRIBE_REASONS = ['notInterested', 'tooMany', 'neverSignedUp', 'notRelevant', 'other'] as const
export type UnsubscribeReason = (typeof UNSUBSCRIBE_REASONS)[number]

/** Leaving one list, or every mail the organisation sends. */
export type UnsubscribeScope = 'list' | 'all'

/** What one recipient did with a sent campaign. Clicked implies opened. */
export const RECIPIENT_OUTCOMES = ['opened', 'unopened', 'clicked', 'bounced', 'unsubscribed'] as const
export type RecipientOutcome = (typeof RECIPIENT_OUTCOMES)[number]

/** The report's recipients strip: everyone, or one outcome. */
export const RECIPIENT_FILTERS = ['all', ...RECIPIENT_OUTCOMES] as const
export type RecipientFilter = (typeof RECIPIENT_FILTERS)[number]

/** A team's contact list, as `GET /api/comms/contact-lists` answers it. */
export type ContactList = { count: number; createdAt: string; id: string; name: string }

/** An agent a person may put in charge of what a campaign's recipients do; `team` is the shared kind. */
export type FollowUpAgent = { id: string; name: string; visibility: 'private' | 'team' }

/** An address the team may send from. */
export type SenderAddress = { email: string; name: string }

export type CampaignStats = {
  bounced: number
  clickedUnique: number
  clicksTotal: number
  complaints: number
  delivered: number
  /** Opens and clicks per hour for the first 24 hours after the send. */
  firstDay: ReadonlyArray<{ clicks: number; hour: number; opens: number }>
  lastClickedAt: string | null
  lastOpenedAt: string | null
  links: ReadonlyArray<{ clickedUnique: number; clicksTotal: number; label: string; url: string }>
  openedUnique: number
  opensTotal: number
  recipients: number
  unsubscribeReasons: Readonly<Record<UnsubscribeReason | 'unspecified', number>>
  unsubscribed: { all: number; list: number }
}

export type Campaign = {
  /** Set on this campaign alone; `null` inherits the list's agent, then the default. */
  agentId: string | null
  content: EmailDocument
  createdAt: string
  fromEmail: string
  fromName: string
  id: string
  listId: string | null
  /** The campaign's name for the team; the subject is what recipients see. */
  name: string
  previewText: string
  /** The campaign this one re-sends, and to whom. */
  resend: { newPeople: boolean; of: string; unopened: boolean } | null
  scheduledFor: string | null
  sentAt: string | null
  stats: CampaignStats | null
  status: CampaignStatus
  subject: string
  updatedAt: string
}

export type RecipientActivity = {
  bounce: 'hard' | 'soft' | null
  clicks: number
  contactId: string
  email: string
  lastActivityAt: string | null
  name: string
  opens: number
  outcome: RecipientOutcome
  unsubscribe: { reason: UnsubscribeReason | null; scope: UnsubscribeScope } | null
}

/** Who follows up on what recipients do: one default, and a choice per list. */
export type FollowUpSettings = { byList: Readonly<Record<string, string>>; defaultAgentId: string | null }

/** A Documents folder the team keeps newsletter pictures in. */
export type PicturesFolder = { id: string; name: string; path: string }

export type NewsletterSettings = {
  followUp: FollowUpSettings
  /** The address every email's footer carries, as the law asks. */
  postalAddress: string
  picturesFolder: PicturesFolder | null
  senders: readonly SenderAddress[]
}

/** A saved starting point: a preset of Nessie's, or one the team saved. */
export type EmailTemplate = {
  content: EmailDocument
  id: string
  name: string
  /** A preset is Nessie's and cannot be deleted; a saved one is the team's. */
  origin: 'preset' | 'saved'
  savedAt: string | null
}

export const rate = (part: number, whole: number): number => (whole > 0 ? part / whole : 0)

export const openRate = (stats: CampaignStats): number => rate(stats.openedUnique, stats.delivered)
export const clickRate = (stats: CampaignStats): number => rate(stats.clickedUnique, stats.delivered)
export const unsubscribeRate = (stats: CampaignStats): number =>
  rate(stats.unsubscribed.all + stats.unsubscribed.list, stats.delivered)
export const bounceRate = (stats: CampaignStats): number => rate(stats.bounced, stats.recipients)

/** The people who got the email and did not open it: the resend's second audience. */
export const unopenedCount = (stats: CampaignStats): number => Math.max(0, stats.delivered - stats.openedUnique)

/** The campaign's agent and where the choice came from, or nothing when nobody follows up. */
export const effectiveAgent = (
  campaign: Pick<Campaign, 'agentId' | 'listId'>,
  settings: FollowUpSettings,
): { agentId: string; source: 'campaign' | 'default' | 'list' } | null => {
  if (campaign.agentId) return { agentId: campaign.agentId, source: 'campaign' }
  const forList = campaign.listId ? settings.byList[campaign.listId] : undefined
  if (forList) return { agentId: forList, source: 'list' }
  if (settings.defaultAgentId) return { agentId: settings.defaultAgentId, source: 'default' }
  return null
}

/** The steps a draft still needs before it can go, in the order the page lists them. */
export const SETUP_STEPS = ['recipients', 'sender', 'subject', 'content'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

export const missingSteps = (campaign: Campaign): SetupStep[] => {
  const missing: SetupStep[] = []
  if (!campaign.listId) missing.push('recipients')
  if (!campaign.fromEmail.trim() || !campaign.fromName.trim()) missing.push('sender')
  if (!campaign.subject.trim()) missing.push('subject')
  if (campaign.content.blocks.length === 0) missing.push('content')
  return missing
}

export const isReadyToSend = (campaign: Campaign): boolean => missingSteps(campaign).length === 0

export const matchesFilter = (campaign: Campaign, filter: CampaignFilter): boolean =>
  filter === 'all' ? true : filter === 'sent' ? campaign.status === 'sent' || campaign.status === 'sending'
    : campaign.status === filter

/** A plain contains match over the name and the subject, so a search finds what the eye would. */
export const matchesSearch = (campaign: Campaign, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return [campaign.name, campaign.subject].some((value) => value.toLocaleLowerCase().includes(needle))
}

/** Newest first: by when it was sent, is due, or was last touched. */
export const campaignMoment = (campaign: Campaign): string =>
  campaign.sentAt ?? campaign.scheduledFor ?? campaign.updatedAt

export const sortCampaigns = (campaigns: readonly Campaign[]): Campaign[] =>
  [...campaigns].sort((a, b) => campaignMoment(b).localeCompare(campaignMoment(a)) || a.id.localeCompare(b.id))

/**
 * Who a resend can go to: the people who joined the list after the send and
 * never got it, and the people who got it and did not open it.
 */
export const resendAudience = (
  campaign: Campaign,
  list: ContactList | null,
): { newPeople: number; unopened: number } => ({
  newPeople: list && campaign.stats ? Math.max(0, list.count - campaign.stats.recipients) : 0,
  unopened: campaign.stats ? unopenedCount(campaign.stats) : 0,
})

export const resendCount = (
  audience: { newPeople: number; unopened: number },
  choice: { newPeople: boolean; unopened: boolean },
): number => (choice.newPeople ? audience.newPeople : 0) + (choice.unopened ? audience.unopened : 0)

export const matchesRecipientFilter = (row: RecipientActivity, filter: RecipientFilter): boolean =>
  filter === 'all' ? true : filter === 'opened' ? row.outcome === 'opened' || row.outcome === 'clicked'
    : row.outcome === filter

export const recipientCounts = (rows: readonly RecipientActivity[]): Record<RecipientFilter, number> => ({
  all: rows.length,
  bounced: rows.filter((row) => row.outcome === 'bounced').length,
  clicked: rows.filter((row) => row.outcome === 'clicked').length,
  opened: rows.filter((row) => row.outcome === 'opened' || row.outcome === 'clicked').length,
  unopened: rows.filter((row) => row.outcome === 'unopened').length,
  unsubscribed: rows.filter((row) => row.outcome === 'unsubscribed').length,
})

/** The whole send's counts per outcome, which the report's strip shows even when the table holds one page. */
export const recipientCountsFromStats = (stats: CampaignStats): Record<RecipientFilter, number> => ({
  all: stats.recipients,
  bounced: stats.bounced,
  clicked: stats.clickedUnique,
  opened: stats.openedUnique,
  unopened: unopenedCount(stats),
  unsubscribed: stats.unsubscribed.all + stats.unsubscribed.list,
})

/** The sent campaigns' average, the baseline a single campaign is judged against. One number, on every screen. */
export const averageRates = (campaigns: readonly Campaign[]): { click: number; open: number; unsubscribe: number } => {
  const sent = campaigns.flatMap((campaign) =>
    campaign.status === 'sent' && campaign.stats && campaign.stats.delivered > 0 ? [campaign.stats] : [])
  const mean = (pick: (stats: CampaignStats) => number) =>
    sent.length ? sent.reduce((sum, stats) => sum + pick(stats), 0) / sent.length : 0
  return { click: mean(clickRate), open: mean(openRate), unsubscribe: mean(unsubscribeRate) }
}

/** Clearly above or below the team's own average: a fifth either way; anything closer is typical. */
export const compareToAverage = (value: number, average: number): 'above' | 'below' | 'typical' => {
  if (average <= 0) return 'typical'
  const ratio = value / average
  return ratio >= 1.2 ? 'above' : ratio <= 0.8 ? 'below' : 'typical'
}

import {
  emptyNewsletterSkipped,
  type CommsContactList,
  type NewsletterAudience,
  type NewsletterCampaign,
  type NewsletterCampaignSummary,
  type NewsletterPublicUnsubscribe,
  type NewsletterRecipient,
  type NewsletterRecordStanding,
  type NewsletterSender,
  type NewsletterSettings,
  type NewsletterSkipped,
  type NewsletterTemplate,
} from '@nessie/schemas'

import {
  CAMPAIGN, LIST, LISTS, LIST_SKIPPED, NOW, SENDERS, SETTINGS, TEAM, TEMPLATES, campaigns, goingOut, reportFor,
} from './mock-data'
import { personAt, recipientsFor } from './mock-recipients'

/**
 * What the mocked API holds between requests: the team's newsletter rows as a
 * server would keep them. A screen changes it only through a route, so one
 * screen's write is the next screen's read.
 */
export type MockState = {
  /** How far each draft's audience has been read, by campaign. */
  audiences: Map<string, number>
  campaigns: NewsletterCampaign[]
  lists: CommsContactList[]
  /** Under `list-moved`: whether the list has already moved under a send once. */
  moved: boolean
  recipients: Map<string, NewsletterRecipient[]>
  senders: NewsletterSender[]
  serial: number
  settings: NewsletterSettings
  subscriberAlerts: { agentId: string | null; agentUnavailable: boolean; cadence: 'immediate' | 'daily' | 'weekly';
    channel: 'off' | 'notification' | 'email'; emailUnavailable: boolean; timezone: string }
  /** What the newsletters know about the one record the fixture opens. */
  standing: NewsletterRecordStanding
  /** The unsubscribe links that verify, by token, and where each address stands. */
  subscriptions: Map<string, NewsletterPublicUnsubscribe>
  templates: NewsletterTemplate[]
}

/** The switches a picture is taken under; each names one state a screen can be in. */
export const SCENARIOS = [
  'challenge-set', 'conflict', 'crm-down', 'empty', 'empty-list', 'failing', 'list-moved', 'loading', 'no-address', 'no-senders',
  'consent-declined', 'consent-none', 'paused-limit', 'paused-mailbox', 'picture-gone', 'reading', 'sending',
  'late-campaigns', 'late-people', 'retry-lists', 'saving-design', 'saving-content', 'refuse-setup',
  'permission-required', 'permission-expired', 'permission-unavailable', 'permission-failing', 'permission-inflight',
  'subscriber-alerts',
  'subscriber-agent-unavailable',
  'subscriber-email-unavailable',
] as const
export type Scenario = (typeof SCENARIOS)[number]

/** The record whose page the fixture pictures: the first person on every list. */
export const RECORD_ID = personAt(0).record.recordId

const PAUSE_UNTIL = new Date(NOW + 12 * 60_000).toISOString()

export const createState = (scenario: ReadonlySet<Scenario>): MockState => {
  const rows = scenario.has('empty') ? [] : campaigns()
  if (scenario.has('empty-list')) {
    const ready = rows.find((row) => row.id === CAMPAIGN.readyDraft)
    if (ready) ready.listId = LIST.tradeFair
  }
  const paused = scenario.has('paused-limit') ? 'providerLimit' as const
    : scenario.has('paused-mailbox') ? 'senderUnavailable' as const : null
  if (paused || scenario.has('sending')) rows.unshift(goingOut(paused ? { reason: paused, until: PAUSE_UNTIL } : null))
  const person = personAt(0)
  return {
    audiences: new Map(),
    campaigns: rows,
    lists: LISTS.map((list) => ({ ...list })),
    moved: false,
    recipients: new Map(),
    senders: scenario.has('no-senders') ? [] : SENDERS,
    serial: 0,
    settings: {
      ...structuredClone(SETTINGS),
      ...(scenario.has('no-address') ? { postalAddress: '' } : {}),
      ...(scenario.has('challenge-set')
        ? { challenge: { provider: 'turnstile' as const, secretSet: true, siteKey: '1x00000000000000000000AA' } } : {}),
    },
    subscriberAlerts: scenario.has('subscriber-agent-unavailable')
      ? { agentId: '60000000-0000-4000-8000-000000000099', agentUnavailable: true,
        cadence: 'daily', channel: 'notification', emailUnavailable: false, timezone: 'Europe/London' }
      : scenario.has('subscriber-email-unavailable')
        ? { agentId: null, agentUnavailable: false, cadence: 'daily', channel: 'email',
          emailUnavailable: true, timezone: 'Europe/London' }
        : scenario.has('subscriber-alerts')
          ? { agentId: null, agentUnavailable: false, cadence: 'daily', channel: 'email',
            emailUnavailable: false, timezone: 'Europe/London' }
          : { agentId: null, agentUnavailable: false, cadence: 'immediate', channel: 'off',
            emailUnavailable: false, timezone: 'Europe/London' },
    standing: {
      consent: scenario.has('consent-none') ? null
        : scenario.has('consent-declined') ? { at: '2026-06-06T08:12:00.000Z', source: 'unsubscribe', state: 'declined' }
          : { at: '2026-10-01T07:30:00.000Z', source: 'signup_form', state: 'confirmed' },
      recent: [
        { campaignId: CAMPAIGN.october, name: 'October hours', outcome: 'clicked', sentAt: '2026-10-01T07:30:00.000Z' },
        { campaignId: CAMPAIGN.september, name: 'September news', outcome: 'opened', sentAt: '2026-09-14T07:30:00.000Z' },
        { campaignId: CAMPAIGN.june, name: 'June news', outcome: 'unopened', sentAt: '2026-06-01T07:30:00.000Z' },
      ],
      skipped: [
        {
          at: '2026-06-06T08:12:00.000Z', email: person.email, id: '90000000-0000-4000-8000-000000000001',
          kind: 'unsubscribed', list: { id: LIST.alumni, name: 'Workshop alumni' }, reason: 'tooMany',
        },
        {
          at: '2026-03-03T07:31:00.000Z', email: 'jana@stara-prazirna.cz', id: '90000000-0000-4000-8000-000000000002',
          kind: 'bounced', list: null, reason: null,
        },
      ],
    },
    subscriptions: new Map([
      ['tok-jana', { email: person.email, scope: null, teamName: TEAM.name }],
      ['tok-left', { email: person.email, scope: 'list', teamName: TEAM.name }],
    ]),
    templates: scenario.has('empty') ? [] : TEMPLATES.map((template) => ({ ...template })),
  }
}

/** A row id no seeded row has: the next of a counter, so a run makes the same ids every time. */
export const nextId = (state: MockState, group: string): string => {
  state.serial += 1
  return `${group}f000000-0000-4000-8000-${String(state.serial).padStart(12, '0')}`
}

export const summaryOf = (campaign: NewsletterCampaign): NewsletterCampaignSummary => {
  const summary: Partial<NewsletterCampaign> = { ...campaign }
  delete summary.content
  delete summary.sendContext
  return summary as NewsletterCampaignSummary
}

export const recipientsOf = (state: MockState, campaign: NewsletterCampaign): NewsletterRecipient[] => {
  const held = state.recipients.get(campaign.id)
  if (held) return held
  const rows = recipientsFor(campaign)
  state.recipients.set(campaign.id, rows)
  return rows
}

/** Who a draft would go to once its whole list is read, and who it would leave out. */
const fullAudience = (
  state: MockState, campaign: NewsletterCampaign,
): { skipped: NewsletterSkipped; total: number } | null => {
  const list = state.lists.find((row) => row.id === campaign.listId) ?? null
  const resend = campaign.resend
  if (resend) {
    const original = state.campaigns.find((row) => row.id === resend.of)
    if (!original) return null
    const missed = reportFor(original, list).resendAudience
    const total = (resend.newPeople ? missed.newPeople : 0) + (resend.unopened ? missed.unopened : 0)
    // A few of the people it missed have unsubscribed since.
    return { skipped: { ...emptyNewsletterSkipped(), unsubscribed: Math.min(4, total) }, total }
  }
  return list ? { skipped: LIST_SKIPPED[list.id] ?? emptyNewsletterSkipped(), total: list.count } : null
}

/** The slice of a list one audience request reads: a list of 1,840 takes three. */
const SLICE = 700

/**
 * One audience request: reads the next slice and answers how far it has got.
 * `stuck` holds it at the first slice, for the picture of a list being read.
 */
export const readAudience = (
  state: MockState, campaign: NewsletterCampaign, restart: boolean, stuck: boolean,
): NewsletterAudience | null => {
  const full = fullAudience(state, campaign)
  if (!full) return null
  const before = restart ? 0 : state.audiences.get(campaign.id) ?? 0
  const looked = stuck && full.total > SLICE ? SLICE : Math.min(full.total, before + SLICE)
  state.audiences.set(campaign.id, looked)
  const share = full.total > 0 ? looked / full.total : 1
  const skipped = Object.fromEntries(Object.entries(full.skipped).map(([reason, count]) =>
    [reason, looked >= full.total ? count : Math.floor(count * share)])) as NewsletterSkipped
  const left = Object.values(skipped).reduce((sum, count) => sum + count, 0)
  return { looked, recipients: looked - left, skipped, state: looked >= full.total ? 'ready' : 'resolving', total: full.total }
}

/** The audience a send or a schedule is admitted with: only one read to the end counts. */
export const settledAudience = (state: MockState, campaign: NewsletterCampaign): NewsletterAudience | null => {
  const full = fullAudience(state, campaign)
  if (!full || (state.audiences.get(campaign.id) ?? -1) < full.total) return null
  const left = Object.values(full.skipped).reduce((sum, count) => sum + count, 0)
  return { looked: full.total, recipients: full.total - left, skipped: full.skipped, state: 'ready', total: full.total }
}

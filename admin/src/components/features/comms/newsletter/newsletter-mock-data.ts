import { DEFAULT_STYLE, type EmailDocument } from './email-blocks'
import {
  UNSUBSCRIBE_REASONS,
  type Campaign,
  type CampaignStats,
  type ContactList,
  type FollowUpAgent,
  type NewsletterSettings,
  type RecipientActivity,
  type RecipientOutcome,
  type UnsubscribeReason,
} from './newsletter-model'

/**
 * A small business's year of newsletters, deterministic so a picture is the
 * same picture tomorrow. This is what the pages read until the API exists
 * (docs/plans/2026-10-13-newsletter-campaigns-ui.md → "What is still mocked").
 */

export const TEAM = { id: 'bbbbbbbb-0000-4000-8000-000000000001', name: 'Acme Coffee' }

export const LISTS: ContactList[] = [
  { count: 1840, createdAt: '2026-01-12T09:00:00.000Z', id: 'l1', name: 'Newsletter' },
  { count: 96, createdAt: '2026-03-02T09:00:00.000Z', id: 'l2', name: 'Workshop alumni' },
  { count: 0, createdAt: '2026-10-09T09:00:00.000Z', id: 'l3', name: 'Trade fair 2026' },
]

export const AGENTS: FollowUpAgent[] = [
  { id: 'a1', name: 'Scout', visibility: 'team' },
  { id: 'a2', name: 'Mia', visibility: 'team' },
  { id: 'a3', name: 'My helper', visibility: 'private' },
]

export const SETTINGS: NewsletterSettings = {
  followUp: { byList: { l2: 'a2' }, defaultAgentId: 'a1' },
  picturesFolder: { id: 'f1', name: 'Newsletter pictures', path: 'Marketing / Newsletter pictures' },
  postalAddress: 'Acme Coffee s.r.o., Vinohradská 12, 120 00 Praha 2',
  senders: [
    { email: 'hello@acmecoffee.cz', name: 'Acme Coffee' },
    { email: 'events@acmecoffee.cz', name: 'Acme Coffee events' },
  ],
}

/** The pictures in the team's folder; a mock draws a tinted panel for each. */
export type Picture = { addedAt: string; hue: number; id: string; name: string }

export const PICTURES: Picture[] = [
  { addedAt: '2026-09-30T10:00:00.000Z', hue: 28, id: 'p1', name: 'autumn-blend.jpg' },
  { addedAt: '2026-09-18T10:00:00.000Z', hue: 160, id: 'p2', name: 'roastery-door.jpg' },
  { addedAt: '2026-08-02T10:00:00.000Z', hue: 210, id: 'p3', name: 'cold-brew-cans.jpg' },
  { addedAt: '2026-06-14T10:00:00.000Z', hue: 340, id: 'p4', name: 'summer-terrace.jpg' },
  { addedAt: '2026-04-21T10:00:00.000Z', hue: 95, id: 'p5', name: 'latte-art-class.jpg' },
  { addedAt: '2026-02-08T10:00:00.000Z', hue: 265, id: 'p6', name: 'team-photo.jpg' },
]

export const FOLDERS = [
  { id: 'f1', name: 'Newsletter pictures', path: 'Marketing / Newsletter pictures' },
  { id: 'f2', name: 'Brand', path: 'Marketing / Brand' },
  { id: 'f3', name: 'Product photos', path: 'Shop / Product photos' },
]

/** mulberry32: a tiny seeded generator, so every mock number is stable. */
const seeded = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

const hash = (text: string): number => [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)

const LINKS = [
  { label: 'Order the autumn blend', url: 'https://acmecoffee.cz/shop/autumn-blend' },
  { label: 'Book a seat', url: 'https://acmecoffee.cz/workshops' },
  { label: 'Opening hours', url: 'https://acmecoffee.cz/visit' },
  { label: 'Our story', url: 'https://acmecoffee.cz/about' },
]

const stats = (
  seed: number,
  recipients: number,
  openShare: number,
  clickShare: number,
  unsubscribed: { all: number; list: number },
  sentAt: string,
): CampaignStats => {
  const random = seeded(seed)
  const bounced = Math.round(recipients * 0.012)
  const delivered = recipients - bounced
  const openedUnique = Math.round(delivered * openShare)
  const clickedUnique = Math.round(delivered * clickShare)
  const firstDay = Array.from({ length: 24 }, (_, hour) => {
    const curve = hour < 3 ? 0.18 - hour * 0.04 : hour < 12 ? 0.05 - hour * 0.003 : 0.012
    const opens = Math.round(openedUnique * curve * (0.8 + random() * 0.4))
    return { clicks: Math.round(opens * clickShare / openShare * (0.7 + random() * 0.6)), hour, opens }
  })
  const links = LINKS.slice(0, 2 + Math.floor(random() * 3)).map((link, index) => {
    const clickedUniqueLink = Math.max(1, Math.round(clickedUnique * (0.55 - index * 0.15)))
    return { ...link, clickedUnique: clickedUniqueLink, clicksTotal: Math.round(clickedUniqueLink * 1.4) }
  })
  const reasons: Record<UnsubscribeReason | 'unspecified', number> = {
    neverSignedUp: 0, notInterested: 0, notRelevant: 0, other: 0, tooMany: 0, unspecified: 0,
  }
  for (let left = unsubscribed.all + unsubscribed.list; left > 0; left -= 1) {
    const pick = random()
    const key = pick < 0.45 ? 'unspecified' : UNSUBSCRIBE_REASONS[Math.floor((pick - 0.45) / 0.55 * 5)] ?? 'other'
    reasons[key] += 1
  }
  const sent = new Date(sentAt).getTime()
  return {
    bounced, clickedUnique, clicksTotal: Math.round(clickedUnique * 1.45), complaints: unsubscribed.all > 8 ? 1 : 0,
    delivered, firstDay,
    lastClickedAt: new Date(sent + 3 * 86_400_000).toISOString(),
    lastOpenedAt: new Date(sent + 9 * 86_400_000).toISOString(),
    links, openedUnique, opensTotal: Math.round(openedUnique * 1.6), recipients, unsubscribeReasons: reasons,
    unsubscribed,
  }
}

/** A sent email's content, as a person wrote it: user data, not product copy. */
const letter = (heading: string, body: string, button: string, pictureId: string | null): EmailDocument => ({
  blocks: [
    { align: 'left', id: `${heading}-logo`, size: 'md', type: 'logo' },
    { align: 'left', id: `${heading}-h`, level: 1, text: heading, type: 'heading' },
    ...(pictureId
      ? [{ align: 'center' as const, alt: heading, id: `${heading}-i`, link: '', pictureId, type: 'image' as const, width: 'full' as const }]
      : []),
    { align: 'left', id: `${heading}-t`, text: body, type: 'text' },
    { align: 'left', id: `${heading}-b`, label: button, type: 'button', url: LINKS[0]!.url },
  ],
  style: { ...DEFAULT_STYLE },
})

const campaign = (
  fields: Pick<Campaign, 'id' | 'name' | 'subject' | 'status'> & Partial<Campaign>,
): Campaign => ({
  agentId: null,
  content: letter(fields.subject, 'Thank you for reading. Here is what is new at the roastery this month.', 'Read more', 'p1'),
  createdAt: fields.sentAt ?? fields.scheduledFor ?? '2026-10-10T09:00:00.000Z',
  fromEmail: 'hello@acmecoffee.cz',
  fromName: 'Acme Coffee',
  listId: 'l1',
  previewText: '',
  resend: null,
  scheduledFor: null,
  sentAt: null,
  stats: null,
  updatedAt: fields.sentAt ?? fields.scheduledFor ?? '2026-10-12T15:20:00.000Z',
  ...fields,
})

const sent = (
  id: string, name: string, subject: string, sentAt: string, recipients: number, open: number, click: number,
  unsubscribed: { all: number; list: number }, extra: Partial<Campaign> = {},
): Campaign => campaign({
  id, name, sentAt, status: 'sent', subject,
  stats: stats(hash(id), recipients, open, click, unsubscribed, sentAt), ...extra,
})

export const CAMPAIGNS: Campaign[] = [
  campaign({
    id: 'c-draft-1', name: 'Christmas gift boxes', status: 'draft', subject: 'Gift boxes are back: order by 15 December',
    content: letter('Gift boxes are back', 'Three roasts, a mug and a card, boxed and posted anywhere in the EU.', 'Order a box', 'p1'),
    createdAt: '2026-10-12T15:20:00.000Z', previewText: 'Three roasts, a mug and a card.',
  }),
  campaign({
    id: 'c-draft-2', name: 'November news', status: 'draft', subject: '', listId: null, content: { blocks: [], style: { ...DEFAULT_STYLE } },
    createdAt: '2026-10-13T08:10:00.000Z', updatedAt: '2026-10-13T08:10:00.000Z', fromEmail: '', fromName: '',
  }),
  campaign({
    id: 'c-sched-1', name: 'Autumn blend launch', status: 'scheduled', subject: 'The autumn blend is here',
    content: letter('The autumn blend is here', 'Hazelnut, dark chocolate and a long finish. Roasted this week.', 'Order the autumn blend', 'p1'),
    scheduledFor: '2026-10-15T07:30:00.000Z', createdAt: '2026-10-11T10:00:00.000Z', previewText: 'Roasted this week.',
    updatedAt: '2026-10-12T16:40:00.000Z',
  }),
  sent('c-10', 'October hours', 'New opening hours from 1 October', '2026-10-01T07:30:00.000Z', 1812, 0.47, 0.061, { all: 2, list: 3 }),
  sent('c-09b', 'September news: resend', 'In case you missed it: the roastery door is open', '2026-09-18T07:30:00.000Z', 1011, 0.21, 0.026,
    { all: 1, list: 1 }, { resend: { newPeople: true, of: 'c-09', unopened: true } }),
  sent('c-09', 'September news', 'The roastery door is open on Saturdays', '2026-09-14T07:30:00.000Z', 1786, 0.44, 0.052, { all: 3, list: 2 }),
  sent('c-08', 'Cold brew cans', 'Cold brew, now in cans', '2026-08-05T07:30:00.000Z', 1740, 0.58, 0.118, { all: 1, list: 1 }),
  sent('c-07', 'Summer terrace', 'The terrace is open', '2026-07-02T07:30:00.000Z', 1702, 0.41, 0.043, { all: 2, list: 4 }),
  sent('c-06w', 'Alumni: advanced latte art', 'Advanced latte art, Saturday 20 June', '2026-06-04T07:30:00.000Z', 88, 0.71, 0.33, { all: 0, list: 1 },
    { fromEmail: 'events@acmecoffee.cz', fromName: 'Acme Coffee events', listId: 'l2' }),
  sent('c-06', 'June news', 'Summer blends and a new grinder', '2026-06-01T07:30:00.000Z', 1655, 0.36, 0.038, { all: 4, list: 3 }),
  sent('c-05', 'May: too many emails', 'Mother’s Day boxes, last call', '2026-05-07T07:30:00.000Z', 1630, 0.29, 0.021, { all: 9, list: 6 }),
  sent('c-04', 'Latte art class', 'Learn latte art with us in May', '2026-04-14T07:30:00.000Z', 1598, 0.45, 0.087, { all: 1, list: 2 }),
  sent('c-03', 'Spring opening', 'We are open again, and there is cake', '2026-03-03T07:30:00.000Z', 1540, 0.52, 0.064, { all: 2, list: 1 }),
  sent('c-02', 'February news', 'Three new single origins', '2026-02-04T07:30:00.000Z', 1490, 0.39, 0.047, { all: 2, list: 2 }),
]

const FIRST = ['Jana', 'Marek', 'Petra', 'Tomáš', 'Lucie', 'Martin', 'Eva', 'Jakub', 'Anna', 'Pavel', 'Hana', 'Ondřej',
  'Tereza', 'Jiří', 'Klára', 'Lukáš', 'Monika', 'Filip', 'Veronika', 'Adam', 'Sarah', 'James', 'Emily', 'Oliver']
const LAST = ['Nováková', 'Svoboda', 'Dvořáková', 'Černý', 'Procházková', 'Kučera', 'Veselá', 'Horák', 'Němcová',
  'Marek', 'Pokorná', 'Pospíšil', 'Hájková', 'Král', 'Jelínková', 'Růžička', 'Benešová', 'Fiala', 'Sedláčková',
  'Doležal', 'Whitfield', 'Okafor', 'Lindqvist', 'Brennan']
const ascii = (value: string) => value.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')

/**
 * The people a sent campaign went to and what each did, consistent with the
 * campaign's totals in kind if not in count: the report lists a page of them.
 */
export const recipientsFor = (campaign: Campaign, count = 60): RecipientActivity[] => {
  const totals = campaign.stats
  if (!totals) return []
  const random = seeded(hash(campaign.id) + 11)
  const sentAt = new Date(campaign.sentAt ?? Date.now()).getTime()
  // A page of people, with every outcome the campaign had in it: the rare
  // ones (left, bounced) in full up to a handful, the rest in proportion.
  const rare = {
    bounced: Math.min(totals.bounced, 3, count),
    unsubscribed: Math.min(totals.unsubscribed.all + totals.unsubscribed.list, 5, count),
  }
  const rest = count - rare.bounced - rare.unsubscribed
  const clicked = Math.round(rest * totals.clickedUnique / totals.delivered)
  const opened = Math.round(rest * (totals.openedUnique - totals.clickedUnique) / totals.delivered)
  const outcomes: RecipientOutcome[] = [
    ...Array<RecipientOutcome>(rare.unsubscribed).fill('unsubscribed'),
    ...Array<RecipientOutcome>(rare.bounced).fill('bounced'),
    ...Array<RecipientOutcome>(clicked).fill('clicked'),
    ...Array<RecipientOutcome>(opened).fill('opened'),
    ...Array<RecipientOutcome>(Math.max(0, rest - clicked - opened)).fill('unopened'),
  ]
  for (let index = outcomes.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    ;[outcomes[index], outcomes[swap]] = [outcomes[swap]!, outcomes[index]!]
  }
  let leftCount = 0
  return outcomes.map((outcome, index): RecipientActivity => {
    const first = FIRST[(index * 5 + 3) % FIRST.length]!
    const last = LAST[(index * 7 + 1) % LAST.length]!
    const opens = outcome === 'clicked' ? 1 + Math.floor(random() * 4)
      : outcome === 'opened' || outcome === 'unsubscribed' ? 1 + Math.floor(random() * 2) : 0
    const clicks = outcome === 'clicked' ? 1 + Math.floor(random() * 3) : 0
    const activeAt = opens > 0 ? new Date(sentAt + Math.floor(random() * 72) * 3_600_000).toISOString() : null
    const reasonPick = random()
    const left = outcome === 'unsubscribed' ? leftCount++ : 0
    return {
      bounce: outcome === 'bounced' ? (random() < 0.7 ? 'hard' : 'soft') : null,
      clicks,
      contactId: `cccccccc-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      email: `${ascii(first)}.${ascii(last)}@example.cz`,
      lastActivityAt: activeAt,
      name: `${first} ${last}`,
      opens,
      outcome,
      unsubscribe: outcome === 'unsubscribed'
        ? {
            reason: reasonPick < 0.45 ? null : UNSUBSCRIBE_REASONS[Math.floor((reasonPick - 0.45) / 0.55 * 5)] ?? 'other',
            // Both ways out appear on the page: the first left the list, the second stopped all mail, and so on.
            scope: left % 2 === 0 ? 'list' : 'all',
          }
        : null,
    }
  })
}

/** The report a send starts with: everyone it went to, and nothing happened yet. */
export const freshStats = (recipients: number): CampaignStats => ({
  bounced: 0, clickedUnique: 0, clicksTotal: 0, complaints: 0, delivered: recipients,
  firstDay: Array.from({ length: 24 }, (_, hour) => ({ clicks: 0, hour, opens: 0 })),
  lastClickedAt: null, lastOpenedAt: null, links: [], openedUnique: 0, opensTotal: 0, recipients,
  unsubscribeReasons: { neverSignedUp: 0, notInterested: 0, notRelevant: 0, other: 0, tooMany: 0, unspecified: 0 },
  unsubscribed: { all: 0, list: 0 },
})

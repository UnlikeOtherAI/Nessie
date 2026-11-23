import {
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMPTY_BRAND,
  NEWSLETTER_UNSUBSCRIBE_REASONS,
  emptyNewsletterDocument,
  emptyNewsletterSkipped,
  newsletterDelivered,
  newsletterLinks,
  type CommsContactList,
  type NewsletterAgent,
  type NewsletterCampaign,
  type NewsletterCampaignCounts,
  type NewsletterCampaignReport,
  type NewsletterEmailDocument,
  type NewsletterSender,
  type NewsletterSendContext,
  type NewsletterSettings,
  type NewsletterSkipped,
  type NewsletterTemplate,
} from '@nessie/schemas'

/**
 * A small business's year of newsletters, in the contract's own shapes
 * (`@nessie/schemas` `newsletter.ts`) and deterministic, so a picture is the
 * same picture tomorrow. This is what the fixture's mocked API answers from.
 */

/** The fixture's clock: every screen and every answer agrees on it. */
export const NOW = Date.parse('2026-10-13T10:00:00.000Z')
export const NOW_ISO = new Date(NOW).toISOString()

const id = (group: string, serial: number): string => `${group}0000000-0000-4000-8000-${String(serial).padStart(12, '0')}`

export const TEAM = { id: id('1', 1), name: 'Acme Coffee' }
export const DOCUMENTS = {
  brandFolder: id('2', 5), folder: id('2', 2), otherSpace: id('2', 6), photosFolder: id('2', 7), space: id('2', 1),
}
export const PICTURES = { beans: id('2', 3), cafe: id('2', 4) }

/** The campaigns the suite opens by name; `run.mjs` spells the same ids. */
export const CAMPAIGN = {
  blankDraft: id('3', 2), goingOut: id('3', 20), june: id('3', 6), october: id('3', 10), readyDraft: id('3', 1),
  scheduled: id('3', 3), september: id('3', 9), septemberResend: id('3', 19),
}

export const LIST = { alumni: id('5', 2), newsletter: id('5', 1), tradeFair: id('5', 3) }
export const LISTS: CommsContactList[] = [
  { consentRequired: false, count: 1840, createdAt: '2026-01-12T09:00:00.000Z', id: LIST.newsletter, name: 'Newsletter' },
  { consentRequired: false, count: 96, createdAt: '2026-03-02T09:00:00.000Z', id: LIST.alumni, name: 'Workshop alumni' },
  { consentRequired: false, count: 0, createdAt: '2026-10-09T09:00:00.000Z', id: LIST.tradeFair, name: 'Trade fair 2026' },
]

/** Who each list leaves out when its audience is worked out today; the rest get the email. */
export const LIST_SKIPPED: Record<string, NewsletterSkipped> = {
  [LIST.alumni]: { ...emptyNewsletterSkipped(), noEmail: 1, unsubscribed: 3 },
  [LIST.newsletter]: {
    ...emptyNewsletterSkipped(), bounced: 6, declined: 2, duplicate: 1, noEmail: 3, unreadable: 1, unsubscribed: 17,
  },
  [LIST.tradeFair]: emptyNewsletterSkipped(),
}

export const AGENT = { helper: id('6', 3), mia: id('6', 2), scout: id('6', 1) }
export const AGENTS: NewsletterAgent[] = [
  { id: AGENT.scout, name: 'Scout', visibility: 'team' },
  { id: AGENT.mia, name: 'Mia', visibility: 'team' },
  { id: AGENT.helper, name: 'My helper', visibility: 'private' },
]

export const SENDERS: NewsletterSender[] = [
  { address: 'hello@acmecoffee.cz', connectionId: id('4', 1), label: 'Hello' },
  { address: 'events@acmecoffee.cz', connectionId: id('4', 2), label: 'Events' },
]

export const SETTINGS: NewsletterSettings = {
  brand: NEWSLETTER_EMPTY_BRAND,
  challenge: null,
  followUp: { byList: { [LIST.alumni]: AGENT.mia }, defaultAgentId: AGENT.scout },
  picturesFolder: {
    name: 'Newsletter pictures', pageId: DOCUMENTS.folder, path: 'Marketing', spaceId: DOCUMENTS.space,
  },
  postalAddress: 'Acme Coffee s.r.o.\nVinohradská 12, 120 00 Praha 2',
}

/** mulberry32: a tiny seeded generator, so every mock number is stable. */
export const seeded = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export const hash = (text: string): number => [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)

/** A picture drawn here, so the fixture needs no file: two tones and its name. */
export const pictureSvg = (from: string, to: string, label: string): string =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="1072" height="520" viewBox="0 0 1072 520">'
  + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/>`
  + `<stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="1072" height="520" fill="url(#g)"/>`
  + `<text x="40" y="470" font-family="sans-serif" font-size="34" fill="#fff" opacity=".85">${label}</text></svg>`

export const PICTURE_ART: Record<string, string> = {
  [PICTURES.beans]: pictureSvg('#7c4a2d', '#2b1810', 'beans.png'),
  [PICTURES.cafe]: pictureSvg('#d9a441', '#8a4b1c', 'cafe.png'),
}

/** A sent email's content, as a person wrote it: user data, not product copy. */
const letter = (key: string, heading: string, body: string, button: string, url: string): NewsletterEmailDocument => ({
  content: [
    { props: { align: 'left', id: `Logo-${key}`, size: 'md' }, type: 'Logo' },
    { props: { align: 'left', id: `Heading-${key}`, level: 'h1', text: heading }, type: 'Heading' },
    {
      props: { align: 'center', alt: heading, id: `Picture-${key}`, link: '', pictureId: PICTURES.beans, width: 'full' },
      type: 'Picture',
    },
    {
      props: {
        html: `<p>${body} Read about it on <a href="https://acmecoffee.cz/journal">our journal</a>.</p>`, id: `Text-${key}`,
      },
      type: 'Text',
    },
    { props: { align: 'left', id: `Button-${key}`, label: button, url }, type: 'Button' },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
})

/** A draft with one of every kind of block, so the builder and the renderer are pictured whole. */
const everyBlock = (): NewsletterEmailDocument => ({
  content: [
    { props: { align: 'left', id: 'Logo-gift', size: 'md' }, type: 'Logo' },
    { props: { align: 'left', id: 'Heading-gift', level: 'h1', text: 'Gift boxes are back' }, type: 'Heading' },
    {
      props: {
        html: '<p>Three roasts, a mug and a card, boxed and posted anywhere in the EU. '
          + 'Here is <a href="https://acmecoffee.cz/journal/gift-boxes">what goes in this year</a>.</p>'
          + '<ul><li><p>Guji, washed: jasmine and peach</p></li><li><p>Sidamo, natural: blueberry</p></li></ul>',
        id: 'Text-gift',
      },
      type: 'Text',
    },
    {
      props: { align: 'center', alt: 'Roasted beans', id: 'Picture-gift', link: '', pictureId: PICTURES.beans, width: 'full' },
      type: 'Picture',
    },
    {
      props: {
        id: 'Columns-gift',
        layout: 'equal',
        left: [{ props: { align: 'left', id: 'Heading-gift-2', level: 'h2', text: 'Order by 15 December' }, type: 'Heading' }],
        middle: [],
        middleRight: [],
        right: [{
          props: { align: 'left', id: 'Button-gift-2', label: 'Order a box', url: 'https://acmecoffee.cz/shop/gift-boxes' },
          type: 'Button',
        }],
      },
      type: 'Columns',
    },
    { props: { id: 'Divider-gift' }, type: 'Divider' },
    { props: { height: 'sm', id: 'Spacer-gift' }, type: 'Spacer' },
    { props: { align: 'center', id: 'Button-gift', label: 'See every roast', url: 'https://acmecoffee.cz/shop' }, type: 'Button' },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
})

/** What went out with a send: the pictures at addresses a mail app can read without a session. */
export const sendContextFor = (content: NewsletterEmailDocument): NewsletterSendContext => ({
  language: 'en-GB',
  links: newsletterLinks(content).map((link) => ({ label: link.label, url: link.url })),
  logoUrl: null,
  pictures: Object.fromEntries(Object.entries(PICTURE_ART).map(([pictureId, svg]) =>
    [pictureId, `data:image/svg+xml,${encodeURIComponent(svg)}`])),
  postalAddress: SETTINGS.postalAddress,
  teamName: TEAM.name,
})

const draft = (fields: Pick<NewsletterCampaign, 'id' | 'name'> & Partial<NewsletterCampaign>): NewsletterCampaign => {
  const content = fields.content ?? letter(fields.id.slice(-4), fields.subject ?? fields.name,
    'Thank you for reading. Here is what is new at the roastery this month.', 'Read more', 'https://acmecoffee.cz/shop')
  return {
    agentId: null, completedAt: null, content, contentRevision: 1, counts: null, createdAt: '2026-10-10T09:00:00.000Z',
    fromName: 'Acme Coffee', hasContent: content.content.length > 0, listId: LIST.newsletter, paused: null,
    previewText: '', resend: null, scheduledFor: null, sendContext: null, sender: SENDERS[0] ?? null, sentAt: null,
    status: 'draft', subject: '', updatedAt: '2026-10-12T15:20:00.000Z', ...fields,
  }
}

/** A send nothing has come back from yet: `sent` of its people handed to the mail server. */
export const freshCounts = (recipients: number, sent = 0): NewsletterCampaignCounts => ({
  bounced: 0, clicked: 0, failed: 0, opened: 0, recipients, sent, unsubscribedAll: 0, unsubscribedList: 0,
})

/** A send's unique outcomes from its size and the shares that opened and clicked. */
const countsFor = (
  recipients: number, open: number, click: number, left: { all: number; list: number }, failed = 0,
): NewsletterCampaignCounts => {
  const sent = recipients - failed
  const bounced = Math.round(sent * 0.012)
  return {
    bounced, clicked: Math.round((sent - bounced) * click), failed, opened: Math.round((sent - bounced) * open),
    recipients, sent, unsubscribedAll: left.all, unsubscribedList: left.list,
  }
}

const sent = (
  serial: number, name: string, subject: string, sentAt: string, recipients: number, open: number, click: number,
  left: { all: number; list: number }, extra: Partial<NewsletterCampaign> = {},
): NewsletterCampaign => {
  const campaign = draft({
    completedAt: new Date(new Date(sentAt).getTime() + 25 * 60_000).toISOString(), createdAt: sentAt, id: id('3', serial),
    name, sentAt, status: 'sent', subject, updatedAt: sentAt, ...extra,
  })
  return {
    ...campaign,
    counts: extra.counts ?? countsFor(recipients, open, click, left),
    sendContext: sendContextFor(campaign.content),
  }
}

const scheduledContent = letter('sched', 'The autumn blend is here',
  'Hazelnut, dark chocolate and a long finish. Roasted this week.', 'Order the autumn blend', 'https://acmecoffee.cz/shop/autumn-blend')

export const campaigns = (): NewsletterCampaign[] => [
  draft({
    content: everyBlock(), createdAt: '2026-10-12T15:20:00.000Z', id: CAMPAIGN.readyDraft, name: 'Christmas gift boxes',
    previewText: 'Three roasts, a mug and a card.', subject: 'Gift boxes are back: order by 15 December',
  }),
  draft({
    content: emptyNewsletterDocument(), createdAt: '2026-10-13T08:10:00.000Z', fromName: '', id: CAMPAIGN.blankDraft,
    listId: null, name: 'November news', sender: null, updatedAt: '2026-10-13T08:10:00.000Z',
  }),
  draft({
    content: scheduledContent, counts: freshCounts(1812), createdAt: '2026-10-11T10:00:00.000Z',
    id: CAMPAIGN.scheduled, name: 'Autumn blend launch', previewText: 'Roasted this week.',
    scheduledFor: '2026-10-15T07:30:00.000Z', sendContext: sendContextFor(scheduledContent), status: 'scheduled',
    subject: 'The autumn blend is here', updatedAt: '2026-10-12T16:40:00.000Z',
  }),
  sent(10, 'October hours', 'New opening hours from 1 October', '2026-10-01T07:30:00.000Z', 1812, 0.47, 0.061,
    { all: 2, list: 3 }, { counts: countsFor(1812, 0.47, 0.061, { all: 2, list: 3 }, 2) }),
  sent(19, 'September news: resend', 'In case you missed it: the roastery door is open', '2026-09-18T07:30:00.000Z',
    1011, 0.21, 0.026, { all: 1, list: 1 }, { resend: { newPeople: true, of: CAMPAIGN.september, unopened: true } }),
  sent(9, 'September news', 'The roastery door is open on Saturdays', '2026-09-14T07:30:00.000Z', 1786, 0.44, 0.052,
    { all: 3, list: 2 }),
  sent(8, 'Cold brew cans', 'Cold brew, now in cans', '2026-08-05T07:30:00.000Z', 1740, 0.58, 0.118, { all: 1, list: 1 }),
  sent(7, 'Summer terrace', 'The terrace is open', '2026-07-02T07:30:00.000Z', 1702, 0.41, 0.043, { all: 2, list: 4 }),
  sent(16, 'Alumni: advanced latte art', 'Advanced latte art, Saturday 20 June', '2026-06-04T07:30:00.000Z', 88, 0.71,
    0.33, { all: 0, list: 1 }, { fromName: 'Acme Coffee events', listId: LIST.alumni, sender: SENDERS[1] ?? null }),
  sent(6, 'June news', 'Summer blends and a new grinder', '2026-06-01T07:30:00.000Z', 1655, 0.36, 0.038, { all: 4, list: 3 }),
  sent(5, 'May: too many emails', 'Mother’s Day boxes, last call', '2026-05-07T07:30:00.000Z', 1630, 0.29, 0.021,
    { all: 9, list: 6 }),
  sent(4, 'Latte art class', 'Learn latte art with us in May', '2026-04-14T07:30:00.000Z', 1598, 0.45, 0.087,
    { all: 1, list: 2 }),
  sent(13, 'Spring opening', 'We are open again, and there is cake', '2026-03-03T07:30:00.000Z', 1540, 0.52, 0.064,
    { all: 2, list: 1 }),
  sent(12, 'February news', 'Three new single origins', '2026-02-04T07:30:00.000Z', 1490, 0.39, 0.047, { all: 2, list: 2 }),
]

/** A campaign that is going out as the fixture opens: 400 of 1,812 handed to the mail server. */
export const goingOut = (paused: NewsletterCampaign['paused']): NewsletterCampaign => {
  const content = letter('open', 'Roastery open day', 'Come and see the new roaster on Saturday.', 'Tell us you are coming',
    'https://acmecoffee.cz/open-day')
  return draft({
    content, counts: freshCounts(1812, 400), createdAt: '2026-10-13T09:00:00.000Z',
    id: CAMPAIGN.goingOut, name: 'Roastery open day', paused, sendContext: sendContextFor(content),
    sentAt: '2026-10-13T09:52:00.000Z', status: 'sending', subject: 'Roastery open day this Saturday',
    updatedAt: '2026-10-13T09:52:00.000Z',
  })
}

export const TEMPLATES: NewsletterTemplate[] = [
  {
    content: letter('tpl', 'This month at Acme Coffee', 'One paragraph on the month, then the links.', 'Visit the shop',
      'https://acmecoffee.cz/shop'),
    createdAt: '2026-09-02T09:00:00.000Z', id: id('7', 1), name: 'Monthly news',
  },
]

/**
 * What a sent campaign's report holds beside its counts, consistent with
 * them: the first day's curve, the links the email really has, why people
 * left, and who on the list it never reached.
 */
export const reportFor = (campaign: NewsletterCampaign, list: CommsContactList | null): NewsletterCampaignReport => {
  const counts = campaign.counts
  if (!counts) throw new Error(`${campaign.name} has not gone out`)
  const random = seeded(hash(campaign.id))
  const delivered = newsletterDelivered(counts)
  const clickPerOpen = counts.opened > 0 ? counts.clicked / counts.opened : 0
  const firstDay = Array.from({ length: 24 }, (_, hour) => {
    const curve = hour < 3 ? 0.18 - hour * 0.04 : hour < 12 ? 0.05 - hour * 0.003 : 0.012
    const opens = Math.round(counts.opened * curve * (0.8 + random() * 0.4))
    return { clicks: Math.round(opens * clickPerOpen * (0.7 + random() * 0.6)), hour, opens }
  })
  const links = (campaign.sendContext?.links ?? []).map((link, index) => {
    const clickedUnique = Math.max(counts.clicked > 0 ? 1 : 0, Math.round(counts.clicked * (0.7 - index * 0.45)))
    return { ...link, clickedUnique, clicksTotal: Math.round(clickedUnique * 1.4) }
  })
  const unsubscribeReasons: NewsletterCampaignReport['unsubscribeReasons'] = {}
  for (let left = counts.unsubscribedAll + counts.unsubscribedList; left > 0; left -= 1) {
    const pick = random()
    const key = pick < 0.45 ? 'unspecified' : NEWSLETTER_UNSUBSCRIBE_REASONS[Math.floor((pick - 0.45) / 0.55 * 5)] ?? 'other'
    unsubscribeReasons[key] = (unsubscribeReasons[key] ?? 0) + 1
  }
  const skipped: NewsletterSkipped = campaign.resend ? emptyNewsletterSkipped() : {
    ...emptyNewsletterSkipped(), bounced: 2 + Math.floor(random() * 4), noEmail: 3,
    unsubscribed: 6 + Math.floor(random() * 9),
  }
  const onListThen = counts.recipients + Object.values(skipped).reduce((sum, count) => sum + count, 0)
  return {
    clicksTotal: Math.round(counts.clicked * 1.45), firstDay, links, opensTotal: Math.round(counts.opened * 1.6),
    // The follow-up agent was woken about it in the team's follow-up room, a thread per campaign.
    followUpConversation: { channelId: id('7', 1), threadId: campaign.id.replace(/^3/, '8') },
    // A resend is not itself resent from here; the others can reach whoever joined since and whoever did not open.
    resendAudience: campaign.resend ? { newPeople: 0, unopened: 0 } : {
      newPeople: list ? Math.max(0, list.count - onListThen) : 0,
      unopened: Math.max(0, delivered - counts.opened),
    },
    skipped,
    unsubscribeReasons,
  }
}

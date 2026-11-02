import {
  INTERNAL_EVENT_PAYLOAD_MAX_BYTES,
  NEWSLETTER_ACTIVITY_BOUNDS,
  NEWSLETTER_ACTIVITY_TEXT,
  NEWSLETTER_LIMITS,
  internalEventPayloadBytes,
  type NewsletterActivityPayload,
  type NewsletterActivityPerson,
  type NewsletterActivitySummary,
} from '@nessie/schemas'

/**
 * What a follow-up wake carries (docs/standards/newsletter.md → "Follow-up"),
 * built from what the job read. A kickoff carries its payload inline, under a
 * byte limit, and a campaign may have thousands of opens: every list is
 * bounded where it is read, the link table keeps to a share of the limit, and
 * the payload then gives up people — openers first, the least worth a
 * follow-up — until it fits. `more` always says how many it does not name.
 */

/** The share of the limit the link table may take, so long addresses never crowd out the people. */
const LINK_TABLE_SHARE = 0.25

export type NewsletterActivityRead = {
  campaign: { id: string; name: string; subject: string; list: string | null }
  since: Date | null
  /** The newest activity read: where the campaign's cursor moves once the agent is told. */
  until: Date
  /** People in the window, whole: who clicked, who opened without clicking or leaving, who left. */
  counts: { clicked: number; opened: number; unsubscribed: number }
  links: NewsletterActivityPayload['links']
  clicked: NewsletterActivityPayload['clicked']
  opened: NewsletterActivityPayload['opened']
  unsubscribed: NewsletterActivityPayload['unsubscribed']
}

/**
 * Cut to the length the payload's schema counts, and never through a
 * character: half an emoji is not text.
 */
const clip = (value: string, max: number): string => {
  if (value.length <= max) return value
  let kept = ''
  for (const character of value) {
    if (kept.length + character.length > max - 1) break
    kept += character
  }
  return `${kept}…`
}

const person = <Person extends NewsletterActivityPerson>(entry: Person): Person => ({
  ...entry,
  name: clip(entry.name, NEWSLETTER_ACTIVITY_TEXT.name),
  email: clip(entry.email, NEWSLETTER_ACTIVITY_TEXT.email),
  record: entry.record
    ? { ...entry.record, recordId: clip(entry.record.recordId, NEWSLETTER_ACTIVITY_TEXT.recordId) }
    : null,
})

/** The most clicked links, as many as fit in the table's share. */
const linkTable = (read: NewsletterActivityRead, maxBytes: number): NewsletterActivityPayload['links'] => {
  const links: NewsletterActivityPayload['links'] = []
  for (const link of read.links.slice(0, NEWSLETTER_ACTIVITY_BOUNDS.links)) {
    const next = [...links, {
      ...link,
      label: clip(link.label, NEWSLETTER_ACTIVITY_TEXT.label),
      url: clip(link.url, NEWSLETTER_ACTIVITY_TEXT.url),
    }]
    if (internalEventPayloadBytes(next) > maxBytes * LINK_TABLE_SHARE) break
    links.push(next[next.length - 1]!)
  }
  return links
}

const bounded = (read: NewsletterActivityRead, maxBytes: number): NewsletterActivityPayload => {
  const links = linkTable(read, maxBytes)
  const listed = new Set(links.map((link) => link.link))
  const clicked = read.clicked.slice(0, NEWSLETTER_ACTIVITY_BOUNDS.clicked)
    .map((entry) => person({ ...entry, links: entry.links.filter((link) => listed.has(link)) }))
  const opened = read.opened.slice(0, NEWSLETTER_ACTIVITY_BOUNDS.opened).map(person)
  const unsubscribed = read.unsubscribed.slice(0, NEWSLETTER_ACTIVITY_BOUNDS.unsubscribed).map(person)
  return {
    campaign: {
      id: read.campaign.id,
      name: clip(read.campaign.name, NEWSLETTER_LIMITS.nameCharacters),
      subject: clip(read.campaign.subject, NEWSLETTER_LIMITS.subjectCharacters),
      list: read.campaign.list === null ? null : clip(read.campaign.list, NEWSLETTER_ACTIVITY_TEXT.name),
    },
    since: read.since?.toISOString() ?? null,
    until: read.until.toISOString(),
    counts: read.counts,
    links,
    clicked,
    opened,
    unsubscribed,
    more: {
      clicked: Math.max(0, read.counts.clicked - clicked.length),
      opened: Math.max(0, read.counts.opened - opened.length),
      unsubscribed: Math.max(0, read.counts.unsubscribed - unsubscribed.length),
    },
  }
}

/** One person fewer, from the list a follow-up can best do without; null when nobody is left to give up. */
const smaller = (payload: NewsletterActivityPayload): NewsletterActivityPayload | null => {
  for (const list of ['opened', 'unsubscribed', 'clicked'] as const) {
    if (payload[list].length === 0) continue
    return {
      ...payload,
      [list]: payload[list].slice(0, -1),
      more: { ...payload.more, [list]: payload.more[list] + 1 },
    }
  }
  return null
}

/** The payload a wake carries, never over `maxBytes` as the kickoff measures it. */
export const buildNewsletterActivityPayload = (
  read: NewsletterActivityRead,
  maxBytes: number = INTERNAL_EVENT_PAYLOAD_MAX_BYTES,
): NewsletterActivityPayload => {
  let payload = bounded(read, maxBytes)
  while (internalEventPayloadBytes(payload) > maxBytes) {
    const next = smaller(payload)
    if (!next) break
    payload = next
  }
  return payload
}

export const newsletterActivitySummary = (read: NewsletterActivityRead): NewsletterActivitySummary => ({
  campaignId: read.campaign.id,
  since: read.since?.toISOString() ?? null,
  until: read.until.toISOString(),
  clicked: read.counts.clicked,
  opened: read.counts.opened,
  unsubscribed: read.counts.unsubscribed,
})

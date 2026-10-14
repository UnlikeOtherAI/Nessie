import {
  NEWSLETTER_UNSUBSCRIBE_REASONS,
  type NewsletterCampaign,
  type NewsletterRecipient,
  type NewsletterRecipientOutcome,
  type NewsletterRecipientPage,
  type NewsletterRecipientQuery,
} from '@nessie/schemas'

import { TEAM, hash, seeded } from './mock-data'

/**
 * The people a campaign went to, one row each, in exactly the numbers its
 * counts state — so the strip, the server's total and the rows agree — and
 * paged the way the route pages them. The same place in a list is the same
 * person in every campaign: somebody who left in May is the same record in
 * October.
 */

const FIRST = ['Jana', 'Marek', 'Petra', 'Tomáš', 'Lucie', 'Martin', 'Eva', 'Jakub', 'Anna', 'Pavel', 'Hana', 'Ondřej',
  'Tereza', 'Jiří', 'Klára', 'Lukáš', 'Monika', 'Filip', 'Veronika', 'Adam', 'Sarah', 'James', 'Emily', 'Oliver']
const LAST = ['Nováková', 'Svoboda', 'Dvořáková', 'Černý', 'Procházková', 'Kučera', 'Veselá', 'Horák', 'Němcová',
  'Marek', 'Pokorná', 'Pospíšil', 'Hájková', 'Král', 'Jelínková', 'Růžička', 'Benešová', 'Fiala', 'Sedláčková',
  'Doležal', 'Whitfield', 'Okafor', 'Lindqvist', 'Brennan', 'Šimková']
const ascii = (value: string) => value.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')

/** The person at one place in a list: their name, their address and their CRM record. */
export const personAt = (index: number): Pick<NewsletterRecipient, 'email' | 'name' | 'record'> => {
  const first = FIRST[index % FIRST.length] ?? 'Jana'
  const last = LAST[index % LAST.length] ?? 'Nováková'
  const again = Math.floor(index / (FIRST.length * LAST.length))
  return {
    email: `${ascii(first)}.${ascii(last)}${again > 0 ? again + 1 : ''}@example.cz`,
    name: `${first} ${last}`,
    record: { provider: 'deepcrm', recordId: `rec-${String(index + 1).padStart(6, '0')}`, teamKey: TEAM.id },
  }
}

const fill = (outcome: NewsletterRecipientOutcome, count: number): NewsletterRecipientOutcome[] =>
  Array<NewsletterRecipientOutcome>(Math.max(0, count)).fill(outcome)

export const recipientsFor = (campaign: NewsletterCampaign): NewsletterRecipient[] => {
  const counts = campaign.counts
  if (!counts) return []
  const random = seeded(hash(campaign.id) + 11)
  const sentAt = new Date(campaign.sentAt ?? campaign.updatedAt).getTime()
  const left = counts.unsubscribedAll + counts.unsubscribedList
  const waiting = counts.recipients - counts.sent - counts.failed
  const openedOnly = counts.opened - counts.clicked
  const outcomes = [
    ...fill('unsubscribed', left), ...fill('bounced', counts.bounced), ...fill('failed', counts.failed),
    ...fill('clicked', counts.clicked), ...fill('opened', openedOnly), ...fill('waiting', waiting),
  ]
  outcomes.push(...fill('unopened', counts.recipients - outcomes.length))
  for (let index = outcomes.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    const held = outcomes[index] ?? 'unopened'
    outcomes[index] = outcomes[swap] ?? 'unopened'
    outcomes[swap] = held
  }
  let leavers = 0
  return outcomes.map((outcome, index): NewsletterRecipient => {
    const opens = outcome === 'clicked' ? 1 + Math.floor(random() * 4) : outcome === 'opened' ? 1 + Math.floor(random() * 2) : 0
    const clicks = outcome === 'clicked' ? 1 + Math.floor(random() * 3) : 0
    const hard = random() < 0.7
    const reasonPick = random()
    const leaver = outcome === 'unsubscribed' ? leavers++ : 0
    return {
      ...personAt(index),
      bounce: outcome === 'bounced' ? (hard ? 'hard' : 'soft') : null,
      clicks,
      failure: outcome === 'failed' ? '451 4.7.1 Temporary server error. Please try again later.'
        : outcome === 'bounced' ? (hard ? '550 5.1.1 The email account does not exist.' : '452 4.2.2 Mailbox full.') : null,
      id: `80000000-${campaign.id.slice(-4)}-4000-8000-${String(index + 1).padStart(12, '0')}`,
      lastActivityAt: opens > 0 || outcome === 'unsubscribed'
        ? new Date(sentAt + Math.floor(random() * 72) * 3_600_000).toISOString() : null,
      opens,
      outcome,
      unsubscribe: outcome === 'unsubscribed'
        ? {
            reason: reasonPick < 0.45 ? null
              : NEWSLETTER_UNSUBSCRIBE_REASONS[Math.floor((reasonPick - 0.45) / 0.55 * 5)] ?? 'other',
            // The first to leave left the list, the rest every newsletter, in the numbers the counts state.
            scope: leaver < counts.unsubscribedList ? 'list' : 'all',
          }
        : null,
    }
  })
}

const matches = (row: NewsletterRecipient, filter: NewsletterRecipientQuery['filter']): boolean =>
  filter === 'all' ? true : filter === 'opened' ? row.outcome === 'opened' || row.outcome === 'clicked'
    : row.outcome === filter

/** One page of a campaign's recipients: the cursor is simply where the next page starts. */
export const recipientPage = (
  rows: readonly NewsletterRecipient[], query: NewsletterRecipientQuery,
): NewsletterRecipientPage => {
  const needle = query.q?.toLocaleLowerCase() ?? ''
  const found = rows.filter((row) => matches(row, query.filter)
    && (!needle || `${row.name} ${row.email}`.toLocaleLowerCase().includes(needle)))
  const start = Number(query.cursor ?? 0) || 0
  const end = start + query.limit
  return {
    meta: {
      hasMore: end < found.length, nextCursor: end < found.length ? String(end) : null, prevCursor: null,
      total: found.length,
    },
    rows: found.slice(start, end),
  }
}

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
 * counts state, and listed as the route lists them: by email address, a page
 * at a time forward, each filter a fact rather than the row's one outcome —
 * somebody who opened and then left is under Opened and under Unsubscribed
 * both, so the strip's counts and the server's totals agree. The same place in
 * a list is the same person in every campaign.
 */

// Forty first names against forty-seven surnames: a list of up to 1,880 people names nobody twice.
const FIRST = ['Jana', 'Marek', 'Petra', 'Tomáš', 'Lucie', 'Martin', 'Eva', 'Jakub', 'Anna', 'Pavel', 'Hana', 'Ondřej',
  'Tereza', 'Jiří', 'Klára', 'Lukáš', 'Monika', 'Filip', 'Veronika', 'Adam', 'Sarah', 'James', 'Emily', 'Oliver',
  'Zuzana', 'David', 'Barbora', 'Michal', 'Kristýna', 'Vojtěch', 'Markéta', 'Daniel', 'Alena', 'Radek', 'Ivana',
  'Štěpán', 'Sophie', 'Lena', 'Matteo', 'Chloé']
const LAST = ['Nováková', 'Svoboda', 'Dvořáková', 'Černý', 'Procházková', 'Kučera', 'Veselá', 'Horák', 'Němcová',
  'Marek', 'Pokorná', 'Pospíšil', 'Hájková', 'Král', 'Jelínková', 'Růžička', 'Benešová', 'Fiala', 'Sedláčková',
  'Doležal', 'Whitfield', 'Okafor', 'Lindqvist', 'Brennan', 'Šimková', 'Zeman', 'Kolářová', 'Navrátil', 'Čermáková',
  'Urban', 'Vaněk', 'Blažková', 'Kříž', 'Kovář', 'Bartošová', 'Vlček', 'Polák', 'Musilová', 'Kopecký', 'Holub',
  'Bauer', 'Moreau', 'Rossi', 'García', 'Schneider', 'Kowalski', 'Novak']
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

/** What became of one person, finer than the outcome a row shows: leaving is told apart by whether they opened. */
type Fate = Exclude<NewsletterRecipientOutcome, 'unsubscribed'> | 'leftAfterOpening' | 'leftUnopened'

const fill = (fate: Fate, count: number): Fate[] => Array<Fate>(Math.max(0, count)).fill(fate)

export const recipientsFor = (campaign: NewsletterCampaign): NewsletterRecipient[] => {
  const counts = campaign.counts
  if (!counts) return []
  const random = seeded(hash(campaign.id) + 11)
  const sentAt = new Date(campaign.sentAt ?? campaign.updatedAt).getTime()
  const left = counts.unsubscribedAll + counts.unsubscribedList
  // Half of the people who left opened the email first; the rest left from the mail app's own button.
  const leftAfterOpening = Math.min(Math.ceil(left / 2), Math.max(0, counts.opened - counts.clicked))
  const fates = [
    ...fill('leftAfterOpening', leftAfterOpening), ...fill('leftUnopened', left - leftAfterOpening),
    ...fill('bounced', counts.bounced), ...fill('failed', counts.failed), ...fill('clicked', counts.clicked),
    ...fill('opened', counts.opened - counts.clicked - leftAfterOpening),
    ...fill('waiting', counts.recipients - counts.sent - counts.failed),
  ]
  fates.push(...fill('unopened', counts.recipients - fates.length))
  for (let index = fates.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    const held = fates[index] ?? 'unopened'
    fates[index] = fates[swap] ?? 'unopened'
    fates[swap] = held
  }
  let leavers = 0
  const rows = fates.map((fate, index): NewsletterRecipient => {
    const opened = fate === 'clicked' || fate === 'opened' || fate === 'leftAfterOpening'
    const opens = opened ? 1 + Math.floor(random() * (fate === 'clicked' ? 4 : 2)) : 0
    const clicks = fate === 'clicked' ? 1 + Math.floor(random() * 3) : 0
    const hard = random() < 0.7
    const reasonPick = random()
    const leaving = fate === 'leftAfterOpening' || fate === 'leftUnopened'
    const leaver = leaving ? leavers++ : 0
    return {
      ...personAt(index),
      bounce: fate === 'bounced' ? (hard ? 'hard' : 'soft') : null,
      clicks,
      failure: fate === 'failed' ? '451 4.7.1 Temporary server error. Please try again later.'
        : fate === 'bounced' ? (hard ? '550 5.1.1 The email account does not exist.' : '452 4.2.2 Mailbox full.') : null,
      id: `80000000-${campaign.id.slice(-4)}-4000-8000-${String(index + 1).padStart(12, '0')}`,
      lastActivityAt: opens > 0 || leaving
        ? new Date(sentAt + Math.floor(random() * 72) * 3_600_000).toISOString() : null,
      opens,
      // The worst news wins.
      outcome: leaving ? 'unsubscribed' : fate,
      unsubscribe: leaving
        ? {
            reason: reasonPick < 0.45 ? null
              : NEWSLETTER_UNSUBSCRIBE_REASONS[Math.floor((reasonPick - 0.45) / 0.55 * 5)] ?? 'other',
            // The first to leave left the list, the rest every newsletter, in the numbers the counts state.
            scope: leaver < counts.unsubscribedList ? 'list' : 'all',
          }
        : null,
    }
  })
  return rows.sort((a, b) => a.email.localeCompare(b.email))
}

/** Whether a row is under a filter: by what is true of the person, not by the one word the row shows. */
const matches = (row: NewsletterRecipient, filter: NewsletterRecipientQuery['filter']): boolean => {
  switch (filter) {
    case 'all': return true
    case 'opened': return row.opens > 0
    case 'clicked': return row.clicks > 0
    case 'bounced': return row.bounce !== null
    case 'unsubscribed': return row.unsubscribe !== null
    // Delivered and never opened: not still waiting, not refused, not bounced.
    case 'unopened': return row.opens === 0 && row.outcome !== 'waiting' && row.outcome !== 'failed' && row.bounce === null
  }
}

/** One page of a campaign's recipients: the cursor is where the next page starts, and there is no going back. */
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

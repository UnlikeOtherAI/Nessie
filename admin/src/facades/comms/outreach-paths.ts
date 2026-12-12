/**
 * Outreach's addresses: its home, the home's tabs and the pages opened from
 * it. The Clients menu links with them and the Outreach pages read them, so a
 * row and the page it opens agree.
 */

export const OUTREACH_HOME_PATH = '/comms/outreach'

/**
 * The home's tabs, one `tab` param, and the Outreach section's rows in the
 * Clients menu: the batches, and the team's message templates.
 */
export const OUTREACH_HOME_TABS = ['batches', 'templates'] as const
export type OutreachHomeTab = (typeof OUTREACH_HOME_TABS)[number]

export const outreachHomePath = (tab: OutreachHomeTab): string =>
  tab === 'batches' ? OUTREACH_HOME_PATH : `${OUTREACH_HOME_PATH}?tab=${tab}`

/** One batch's page: its setup until it is sent, its delivery after. */
export const outreachBatchPath = (id: string): string => `${OUTREACH_HOME_PATH}/batches/${encodeURIComponent(id)}`

/** A list's "Message this list…" door: New batch, with that list chosen. */
export const outreachNewBatchForListPath = (listId: string): string =>
  `${OUTREACH_HOME_PATH}?new=1&list=${encodeURIComponent(listId)}`

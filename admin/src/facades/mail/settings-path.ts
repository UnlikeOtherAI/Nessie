import { appDocumentPath } from '../../lib/team-path'
import type { ConnectedMailSource } from '@nessie/schemas'

/** OAuth returns to the selected team's review on the current document's origin. */
export const teamGoogleReviewUrl = (): string =>
  new URL(appDocumentPath('/settings/google?reviewChannel=team'), window.location.origin).href

export type MailSettingsTarget = {
  id: string
  scope: 'personal' | 'shared'
  source: ConnectedMailSource
}

const isSharedMailbox = (account: MailSettingsTarget): boolean =>
  account.source === 'mailbox' && account.scope === 'shared'

/**
 * One canonical account detail. A route identifies the account; selected-team
 * entitlement is enforced by its reads, never by a team query in a doorway.
 */
export const connectedMailSettingsPath = (
  account: MailSettingsTarget,
): string => {
  const root = isSharedMailbox(account) ? '/admin/connections' : '/settings/accounts'
  return `${root}/${account.source === 'mailbox' ? 'mailbox' : 'comms'}:${account.id}`
}

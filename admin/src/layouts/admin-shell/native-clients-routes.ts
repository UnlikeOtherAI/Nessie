import { nativeClientsSections } from '../../lib/native-shell'

/**
 * The Clients sections an installed iOS build can draw as native screens. The
 * wire names match `ClientsSection` in
 * `mobile/modules/nessie-chat/ios/Clients/ClientsRoute.swift`; the build
 * advertises the ones it has finished in `window.__nessieNativeShell.nativeClients`.
 */
export const NATIVE_CLIENTS_SECTIONS = [
  'dashboard', 'inbox', 'outbox', 'contacts', 'addContacts', 'records', 'crmSettings', 'businesses',
  'newsletter', 'newsletterContent', 'forms', 'outreach', 'accounts', 'connect', 'settings', 'mail', 'calendar',
] as const
// Canonical mail is handled by the shared Inbox controller and advertised separately
// from the legacy Clients Mail view for compatibility with already-installed shells.
export type NativeClientsSection = typeof NATIVE_CLIENTS_SECTIONS[number] | 'connectedMail'

const MAIL_ACCOUNT_ID = '[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}'
export const NATIVE_CONNECTED_MAIL_RE = new RegExp(
  `^/channels/inbox/(?:all|mail/(?:compose|(?:gmail|microsoft|mailbox)/${MAIL_ACCOUNT_ID}`
    + '(?:/threads/[^/?#]+|/compose)?))/?$',
)

const ID = '[^/?#]+'

/**
 * Which section owns which address. The first match wins, so a narrower
 * address comes before the broader one it would also match. Each section's
 * native screen parses its own identifiers and query; the page only routes.
 */
export const NATIVE_CLIENTS_ROUTES: ReadonlyArray<{ section: NativeClientsSection; pattern: RegExp }> = [
  // Dashboard and tasks.
  { section: 'dashboard', pattern: new RegExp(`^/comms/(?:dashboard|tasks(?:/${ID})?)/?$`) },

  // Inbox and a customer conversation, with its client panel.
  { section: 'inbox', pattern: new RegExp(`^/comms/(?:inbox|conversations/${ID}(?:/client)?)/?$`) },

  // Outbox list and one prepared message.
  { section: 'outbox', pattern: new RegExp(`^/comms/outbox(?:/${ID})?/?$`) },

  // A CRM record under the customers address (provider, team, record).
  { section: 'records', pattern: new RegExp(`^/comms/customers/${ID}/${ID}/${ID}/?$`) },

  // Contacts: people, stages, lists, unlinked, suggestions; one contact.
  { section: 'contacts', pattern: new RegExp(`^/comms/customers(?:/${ID})?/?$`) },

  // The Contacts "+" sheets.
  { section: 'addContacts', pattern: /^\/compose\/clients-(?:contacts|list)\/?$/ },

  // CRM objects and records.
  { section: 'records', pattern: new RegExp(`^/comms/(?:objects/${ID}/${ID}(?:/${ID})?|records/${ID}/${ID}/${ID}/${ID})/?$`) },

  // The record model and settings.
  { section: 'crmSettings', pattern: new RegExp(`^/comms/(?:profile-model/${ID}/${ID}|fields/${ID}|crm-settings|sales-lifecycle)/?$`) },

  // Businesses and locations.
  { section: 'businesses', pattern: new RegExp(`^/comms/(?:businesses(?:/${ID}/${ID}/${ID})?|locations)/?$`) },

  // A campaign's email builder.
  { section: 'newsletterContent', pattern: new RegExp(`^/comms/newsletter/campaigns/${ID}/content/?$`) },

  // Signup forms and contact forms.
  { section: 'forms', pattern: new RegExp(`^/comms/(?:newsletter/forms/${ID}|contact-forms(?:/${ID})?)/?$`) },

  // Newsletter home and one campaign.
  { section: 'newsletter', pattern: new RegExp(`^/comms/newsletter(?:/campaigns/${ID})?/?$`) },

  // Outreach home, a batch, a template.
  { section: 'outreach', pattern: new RegExp(`^/comms/outreach(?:/(?:batches|templates)/${ID})?/?$`) },

  // Connecting a channel, and the Inbox "+" sheet.
  { section: 'connect', pattern: /^\/(?:comms\/accounts\/connect|compose\/clients-channel)\/?$/ },

  // Channels, one channel, its activity and threads.
  {
    section: 'accounts',
    pattern: new RegExp(`^/comms/accounts(?:/${ID}(?:/activity(?:/threads/${ID}(?:/replies/${ID})?)?)?)?/?$`),
  },

  // Saved replies, email tracking, translation, and the Clients introduction.
  {
    section: 'settings',
    pattern: /^\/(?:comms\/(?:saved-replies|email-tracking|translation-settings)|compose\/clients-intro)\/?$/,
  },

  { section: 'connectedMail', pattern: NATIVE_CONNECTED_MAIL_RE },

  // Legacy Clients mailboxes.
  { section: 'mail', pattern: new RegExp(`^/mail(?:/${ID}/${ID}(?:/threads/${ID}|/compose)?)?/?$`) },

  // The team calendar.
  { section: 'calendar', pattern: /^\/calendar\/?$/ },
]

/** The section that owns an address, whether or not this build draws it. */
export function nativeClientsSectionOf(path: string): NativeClientsSection | null {
  const clean = path.split(/[?#]/)[0] ?? ''
  return NATIVE_CLIENTS_ROUTES.find(route => route.pattern.test(clean))?.section ?? null
}

/** Whether the installed build draws this address as a native Clients screen. */
export function isNativeClientsRoute(path: string, sections: ReadonlySet<string> = nativeClientsSections()): boolean {
  if (sections.size === 0) return false
  const section = nativeClientsSectionOf(path)
  return section !== null && sections.has(section)
}

/** Native filters and editor query changes replace the current history entry. */
export function replacesNativeClientsLocation(current: string, target: string): boolean {
  const pathname = current.split(/[?#]/, 1)[0] ?? ''
  return nativeClientsSectionOf(pathname) !== null && target.split(/[?#]/, 1)[0] === pathname
}

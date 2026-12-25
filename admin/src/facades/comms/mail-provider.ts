import type { ConnectedMailSource } from '@nessie/schemas'

export type MailProvider = 'gmail' | 'icloud' | 'other' | 'outlook' | 'yahoo'

const OUTLOOK_DOMAINS = new Set(['hotmail.com', 'live.com', 'msn.com', 'outlook.com'])
const ICLOUD_DOMAINS = new Set(['icloud.com', 'mac.com', 'me.com'])

/**
 * Whose mail service a mailbox is. A Gmail connection says so itself; an
 * IMAP mailbox is known by its address's domain, the one structural fact it
 * carries. Anything else is plain email, never a guess.
 */
export const mailProviderOf = (source: ConnectedMailSource, address: string): MailProvider => {
  if (source === 'gmail') return 'gmail'
  const domain = address.slice(address.lastIndexOf('@') + 1).trim().toLowerCase()
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail'
  if (OUTLOOK_DOMAINS.has(domain) || /^(hotmail|live|outlook)\.[a-z.]+$/u.test(domain)) return 'outlook'
  if (/^(yahoo|ymail)\.[a-z.]+$/u.test(domain) || domain === 'rocketmail.com') return 'yahoo'
  if (ICLOUD_DOMAINS.has(domain)) return 'icloud'
  return 'other'
}

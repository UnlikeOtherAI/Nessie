import type { ConnectedMailSource } from '@nessie/schemas'
import type { CSSProperties, ReactElement } from 'react'
import { useTranslation } from 'react-i18next'

import { GoogleProductMark } from '../google/GoogleProductIcon'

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

// Each service's own colours, drawn small and inline: a mailbox list must not
// wait on, or leak a request to, a third-party image host. Gmail's four-colour
// M is Google's drawing, shared with the Google permission list.
const DRAWINGS: Record<Exclude<MailProvider, 'gmail'>, ReactElement> = {
  icloud: (
    <path d="M6.5 19h11a4.5 4.5 0 0 0 .9-8.91A6 6 0 0 0 6.9 9.1 5 5 0 0 0 6.5 19z" fill="#3693f3" />
  ),
  other: (
    <g fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect height="14" rx="2" width="18" x="3" y="5" />
      <path d="M4 7l8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  ),
  outlook: (
    <>
      <rect fill="#28a8ea" height="15" rx="2" width="14" x="8" y="4.5" />
      <path d="M8.5 8.5l6.75 4.5 6.25-4.5" fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="1.3" />
      <rect fill="#0078d4" height="11" rx="2" width="11" x="2" y="6.5" />
      <ellipse cx="7.5" cy="12" fill="none" rx="2.4" ry="3" stroke="#fff" strokeWidth="1.7" />
    </>
  ),
  yahoo: (
    <>
      <rect fill="#6001d2" height="20" rx="5" width="20" x="2" y="2" />
      <path
        d="M6.6 7.6l3.5 5v4.2M13.6 7.6l-3.5 5M16.9 7.2v5.2"
        fill="none"
        stroke="#fff"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.1"
      />
      <circle cx="16.9" cy="15.9" fill="#fff" r="1.2" />
    </>
  ),
}

/**
 * The mark of the service a mailbox belongs to — Gmail's M, Outlook, Yahoo,
 * iCloud, or a plain envelope — wherever a mailbox is named. Decorative beside
 * a printed name; `labelled` names the service for assistive tech where
 * nothing beside it does.
 */
export const MailProviderMark = ({ address, labelled = false, size = 16, source }: {
  address: string
  labelled?: boolean
  size?: number
  source: ConnectedMailSource
}) => {
  const { t } = useTranslation('mailConnections')
  const provider = mailProviderOf(source, address)
  const box: CSSProperties = { height: size, width: size }
  const mark = provider === 'gmail' ? (
    <span className="inline-flex shrink-0 items-center justify-center" data-mail-provider={provider} style={box}>
      <GoogleProductMark product="gmail" size={Math.round(size * 0.92)} />
    </span>
  ) : (
    <svg
      aria-hidden="true"
      className="shrink-0 text-[color:var(--tx3)]"
      data-mail-provider={provider}
      focusable="false"
      style={box}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
    >
      {DRAWINGS[provider]}
    </svg>
  )
  if (!labelled) return mark
  return (
    <span
      aria-label={t(`mail.provider.${provider}`)}
      className="inline-flex shrink-0 items-center justify-center"
      role="img"
    >
      {mark}
    </span>
  )
}

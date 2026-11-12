import { faFacebookMessenger, faInstagram, faWhatsapp } from '@fortawesome/free-brands-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { CommsEndpoint } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { providerName } from './provider-names'
import { Icon } from '../../primitives/icons'

/**
 * The networks' own marks in their own colours — the way every inbox a
 * person has used before draws them, so a row is recognised before it is
 * read. A Facebook Page's messages are Messenger's, and take its mark.
 */
const BRAND_MARKS = {
  facebook: { color: '#0084ff', icon: faFacebookMessenger },
  instagram: { color: '#e1306c', icon: faInstagram },
  whatsapp: { color: '#25d366', icon: faWhatsapp },
} as const

/**
 * Which network a Clients account or conversation arrived through — the only
 * place a provider becomes a picture. The brand marks are the networks' own
 * (identity, not navigation); email is the outline envelope of the menu glyph
 * family, SMS the phone and a website chat the speech bubble. It is decorative beside a printed name; `labelled`
 * names the network for assistive tech where nothing beside it does.
 */
export const CommsProviderMark = ({ labelled = false, provider, size = 14 }: {
  labelled?: boolean
  provider: CommsEndpoint['provider']
  size?: number
}) => {
  const { t } = useTranslation('comms')
  const box = { height: size, width: size }
  const mark = provider === 'email' ? (
    <svg
      aria-hidden="true"
      className="shrink-0 text-[color:var(--tx3)]"
      data-provider={provider}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      style={box}
      viewBox="0 0 24 24"
    >
      <rect height="14" rx="2" width="18" x="3" y="5" />
      <path d="M4 7l8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : provider === 'sms' ? <Icon name="phone" size="sm" />
    // iMessage on the owner's Mac draws the same message mark as a website chat; the name tells them apart.
    : provider === 'web' || provider === 'imessage' ? (
      <span className="inline-flex shrink-0 text-[color:var(--tx3)]" data-provider={provider}>
        <Icon name="message" size={size >= 16 ? 'md' : 'sm'} />
      </span>
    ) : (
    <FontAwesomeIcon
      aria-hidden="true"
      className="shrink-0"
      data-provider={provider}
      icon={BRAND_MARKS[provider].icon}
      style={{ ...box, color: BRAND_MARKS[provider].color }}
    />
  )
  if (!labelled) return mark
  return (
    <span
      aria-label={providerName(t, provider)}
      className="inline-flex shrink-0 items-center justify-center"
      role="img"
    >
      {mark}
    </span>
  )
}

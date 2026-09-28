import { faInstagram, faWhatsapp } from '@fortawesome/free-brands-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { CommsEndpoint } from '@nessie/schemas'

/**
 * Which network a Clients account or conversation arrived through. The brand
 * marks are the networks' own (identity, not navigation); email is the
 * outline envelope of the menu glyph family.
 */
export const CommsProviderMark = ({ provider, size = 14 }: {
  provider: CommsEndpoint['provider']
  size?: number
}) => {
  const box = { height: size, width: size }
  if (provider === 'whatsapp') {
    return <FontAwesomeIcon aria-hidden="true" className="shrink-0 text-[color:var(--tx3)]" icon={faWhatsapp} style={box} />
  }
  if (provider === 'instagram') {
    return <FontAwesomeIcon aria-hidden="true" className="shrink-0 text-[color:var(--tx3)]" icon={faInstagram} style={box} />
  }
  return (
    <svg
      aria-hidden="true"
      className="shrink-0 text-[color:var(--tx3)]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      style={box}
      viewBox="0 0 24 24"
    >
      <rect height="14" rx="2" width="18" x="3" y="5" />
      <path d="M4 7l8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

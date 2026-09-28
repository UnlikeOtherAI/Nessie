import { faFacebook, faInstagram, faWhatsapp } from '@fortawesome/free-brands-svg-icons'
import { faEnvelope, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { CommsEndpointProvider } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { providerName } from './provider-names'

const MARKS: Record<CommsEndpointProvider, IconDefinition> = {
  email: faEnvelope,
  facebook: faFacebook,
  instagram: faInstagram,
  whatsapp: faWhatsapp,
}

/**
 * The only place a Clients provider becomes a picture: one quiet mark in the
 * secondary text colour, so a list of mixed channels reads by name first and
 * by mark second. It names the provider for assistive tech unless the name is
 * already printed beside it (`decorative`), where saying it twice is noise.
 */
export const ProviderMark = ({
  decorative = false,
  provider,
  size = 14,
}: {
  decorative?: boolean
  provider: CommsEndpointProvider
  size?: number
}) => {
  const { t } = useTranslation('comms')
  return (
    <span
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : providerName(t, provider)}
      className="inline-flex shrink-0 items-center justify-center text-[color:var(--tx3)]"
      data-provider={provider}
      role={decorative ? undefined : 'img'}
      style={{ fontSize: size, height: size, width: size }}
    >
      <FontAwesomeIcon icon={MARKS[provider]} />
    </span>
  )
}

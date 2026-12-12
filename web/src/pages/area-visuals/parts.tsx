// The pieces the area pages' charts and diagrams share (area-visuals/*.tsx):
// the arrow between two steps, words only a screen reader reads, and the
// customer channels with their icons, which the Support flow and the CRM
// record both draw from the `crm.channels` words.
import { faFacebook, faInstagram, faWhatsapp } from '@fortawesome/free-brands-svg-icons'
import {
  faArrowRight,
  faCommentDots,
  faCommentSms,
  faEnvelope,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'

import { useCopy } from '../../i18n/catalog'

/** From one step to the next: right on a wide screen (left in a right-to-left language), down on a phone. */
export const Arrow = () => (
  <span aria-hidden="true" className="n-av-arrow"><FontAwesomeIcon icon={faArrowRight} /></span>
)

export const Hidden = ({ children }: { children: ReactNode }) => <span className="n-av-sr">{children}</span>

export type ChannelKey = 'web' | 'email' | 'text' | 'whatsapp' | 'facebook' | 'instagram'

/** Every channel a customer can write to a team on, in the order the Support page names them. */
export const channelIcons: Record<ChannelKey, IconDefinition> = {
  web: faCommentDots,
  email: faEnvelope,
  text: faCommentSms,
  whatsapp: faWhatsapp,
  facebook: faFacebook,
  instagram: faInstagram,
}

const channelKeys = Object.keys(channelIcons) as ChannelKey[]

export const ChannelList = () => {
  const { channels } = useCopy('crm')
  return (
    <ul className="n-av-channels">
      {channelKeys.map((key) => (
        <li key={key}>
          <FontAwesomeIcon aria-hidden="true" icon={channelIcons[key]} />
          {channels[key]}
        </li>
      ))}
    </ul>
  )
}

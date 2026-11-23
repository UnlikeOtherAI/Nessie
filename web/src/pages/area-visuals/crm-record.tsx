// One customer record and every channel that writes to it: the CRM page's
// "One record for every customer" as a picture. The channels are the
// Support flow's; the record shows the latest conversations from four of them.
// The customer is invented. Translations write the record's notes as his, so
// a new name must stay a man's or the notes need translating again.
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { useCopy } from '../../i18n/catalog'
import { Arrow, ChannelList, channelIcons, type ChannelKey } from './parts'

const customer = { initials: 'DN', name: 'Daniel Novak' }

/** The record's latest conversations, newest last. */
const history = ['web', 'email', 'instagram', 'text'] as const satisfies readonly ChannelKey[]

export const CrmRecord = () => {
  const { channels, record } = useCopy('crm')
  return (
    <figure aria-label={record.label} className="n-av n-av-flow n-av-record">
      <div className="n-av-flow-step">
        <ChannelList />
      </div>
      <Arrow />
      <div className="n-av-record-card">
        <div className="n-av-record-head">
          <span aria-hidden="true" className="n-av-avatar">{customer.initials}</span>
          <span className="n-av-heading">{customer.name}</span>
          <span className="n-av-chip">{record.stage}</span>
        </div>
        <p className="n-av-record-label">{record.history}</p>
        <ul className="n-av-record-items">
          {history.map((key) => (
            <li key={key}>
              <FontAwesomeIcon aria-hidden="true" icon={channelIcons[key]} />
              <span className="n-av-record-channel">{channels[key]}</span>
              <span>{record.items[key]}</span>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  )
}

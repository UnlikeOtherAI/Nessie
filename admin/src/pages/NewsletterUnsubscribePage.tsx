import { useState } from 'react'
import { useParams } from 'react-router-dom'

import { UnsubscribePage, type UnsubscribeState } from '../components/features/comms/newsletter/public/UnsubscribePage'
import { TEAM } from '../components/features/comms/newsletter/newsletter-mock-data'

/**
 * `/newsletter/unsubscribe/:token`: the link in every newsletter's footer.
 * The token names the recipient, the campaign and the list; while the
 * section is a mock, the token's word picks the state the page opens in.
 */
export const NewsletterUnsubscribePage = () => {
  const { token = '' } = useParams()
  const [state, setState] = useState<UnsubscribeState>(
    token === 'expired' ? 'expired' : token === 'already' ? 'already' : 'ask',
  )
  return (
    <UnsubscribePage
      contactEmail="hello@acmecoffee.cz"
      email="jana.novakova@example.cz"
      listName="Newsletter"
      onResubscribe={() => setState('resubscribed')}
      onUnsubscribe={() => setState('done')}
      state={state}
      teamName={TEAM.name}
    />
  )
}

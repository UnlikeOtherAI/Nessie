import { useParams, useSearchParams } from 'react-router-dom'

import { UnsubscribePage } from '../components/features/comms/newsletter/public/UnsubscribePage'

/**
 * `/newsletter/unsubscribe/:token`: the links in every newsletter's footer.
 * The token names the recipient; `?scope=all` is the second link, which
 * arrives with every newsletter already chosen.
 */
export const NewsletterUnsubscribePage = () => {
  const { token = '' } = useParams()
  const [params] = useSearchParams()
  return <UnsubscribePage initialScope={params.get('scope') === 'all' ? 'all' : 'list'} key={token} token={token} />
}

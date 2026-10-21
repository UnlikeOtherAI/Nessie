import { useParams, useSearchParams } from 'react-router-dom'

import { SubscribePage, type SubscribeOutcome } from '../components/features/comms/newsletter/public/SubscribePage'

const OUTCOMES: readonly SubscribeOutcome[] = ['confirmed', 'invalid', 'sent']

/**
 * `/newsletter/subscribe/:formId`: the hosted signup form a team shares as a
 * link, and under `/sent`, `/confirmed` and `/invalid` the pages its
 * confirmation flow lands on. A visitor, not a signed-in person.
 */
export const NewsletterSubscribePage = () => {
  const { formId = '', outcome } = useParams()
  const [params] = useSearchParams()
  const known = OUTCOMES.find((value) => value === outcome) ?? null
  return <SubscribePage email={params.get('email')} formId={formId} key={formId} outcome={known} />
}

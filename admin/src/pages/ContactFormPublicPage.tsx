import { useParams, useSearchParams } from 'react-router-dom'

import { ContactPage, type ContactOutcome } from '../components/features/comms/contact-forms/public/ContactPage'

const OUTCOMES: readonly ContactOutcome[] = ['confirmed', 'invalid', 'sent']

/**
 * `/contact/:formId`: the hosted contact form a team shares as a link, and
 * under `/sent`, `/confirmed` and `/invalid` the pages a submit and the
 * marketing confirmation land on. A visitor, not a signed-in person.
 */
export const ContactFormPublicPage = () => {
  const { formId = '', outcome } = useParams()
  const [params] = useSearchParams()
  const known = OUTCOMES.find((value) => value === outcome) ?? null
  return <ContactPage email={params.get('email')} formId={formId} key={formId} outcome={known} />
}

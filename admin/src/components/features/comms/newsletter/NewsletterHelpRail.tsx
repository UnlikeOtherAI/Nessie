import { HelpRail } from '../../../shared/HelpRail'
import { PageHelpPassages } from '../../../shared/PageHelpPassages'

/**
 * What a campaign or a signup form is, who decides what, what agents do with the numbers, and what the
 * status words mean.
 */
export const NewsletterHelpRail = ({ onClose, topic = 'campaigns' }: {
  onClose: () => void
  /** The campaigns' rail, or the signup forms': the page under one home that the person is on. */
  topic?: 'campaigns' | 'forms'
}) => (
  <HelpRail id="newsletter-help" onClose={onClose}>
    <PageHelpPassages topic={topic === 'forms' ? 'signupForms' : 'newsletters'} />
  </HelpRail>
)

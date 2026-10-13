import { agentCardMailSend, agentCardMailAddRecipients } from './chat-draft-review.mjs'
import { clientsConversationReview } from './clients-review.mjs'

/** The shared email review contract at desktop and phone widths. */
export const mailReviewJourneys = async ({
  adminUrl, assert, browser, createMailFixtures, expectNoErrors, newPage, shot,
}) => {
  await agentCardMailSend({
    adminUrl, assert, browser, expectNoErrors, fixture: createMailFixtures(), newPage, shot,
  })
  await agentCardMailAddRecipients({
    adminUrl, assert, browser, expectNoErrors, fixture: createMailFixtures(), newPage, shot,
  })
  await clientsConversationReview({ adminUrl, assert, browser, shot })
}

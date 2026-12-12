import { normalizeOutboundAddress } from '@nessie/agent-mail'
import { parseNewsletterSettings } from '@nessie/db'
import {
  CONTACT_FORM_PUBLIC_PATHS,
  ContactFormMarketingConfirmationJobSchema,
  UiLanguageSchema,
  renderContactFormMarketingEmail,
} from '@nessie/schemas'
import { issueContactFormMarketingToken } from '@nessie/team-admin'

import { mailboxDomainOf } from '../newsletter/mailbox-send.js'
import { skipSubmissionEmail } from './mailbox-claim.js'
import { sendSubmissionEmail, submissionRetryError, type SubmissionEmailDeps } from './submission-email.js'

/**
 * One `contact.marketing-confirmation` job (docs/standards/contact-forms.md →
 * "The emails"): the email that asks somebody who ticked a contact form's
 * marketing box to confirm it, through the form's notify mailbox, as a
 * signup's confirmation is sent. One button, its confirm link, nothing that
 * counts or tracks. A form with no mailbox sends nothing and the row says so
 * (`noMailbox`); the box stays pending until it lapses.
 */

export type MarketingConfirmationDeps = SubmissionEmailDeps & {
  /** Read per job: a deployment that cannot build the link fails the job before anything is claimed. */
  origins: () => { admin: string; api: string }
  /** Signs the confirmation link: the secret the public confirm route verifies with. */
  secret: string
}

export const sendContactFormMarketingConfirmation = async (
  deps: MarketingConfirmationDeps,
  payload: unknown,
  run: { attempt: number },
): Promise<void> => {
  const job = ContactFormMarketingConfirmationJobSchema.parse(payload)
  const { prisma } = deps
  const submission = await prisma.contactFormSubmission.findUnique({
    where: { id: job.submissionId },
    select: {
      email: true, id: true, marketing: true, organizationId: true, teamId: true,
      form: { select: { language: true, title: true, notifyConnectionId: true, organizationId: true, teamId: true } },
    },
  })
  // Confirmed, lapsed, deleted or another team's: there is nothing to ask.
  if (!submission || submission.teamId !== job.teamId || submission.marketing !== 'pending') return
  const to = normalizeOutboundAddress(submission.email)
  if (!to) {
    await skipSubmissionEmail(prisma, 'marketing', submission.id, 'refused')
    return
  }
  const team = await prisma.team.findFirst({
    where: { id: submission.teamId, project: { organizationId: submission.organizationId } },
    select: { newsletterSettings: true },
  })
  const settings = parseNewsletterSettings(team?.newsletterSettings)
  // A From name is one header line.
  const teamName = submission.form.title.replace(/\s+/g, ' ').trim()
  const rendered = renderContactFormMarketingEmail({
    confirmUrl: `${deps.origins().api}${CONTACT_FORM_PUBLIC_PATHS.confirm(
      issueContactFormMarketingToken(submission.id, deps.secret),
    )}`,
    email: to,
    language: UiLanguageSchema.parse(submission.form.language),
    postalAddress: settings?.postalAddress ?? '',
    teamName,
  })
  const outcome = await sendSubmissionEmail(deps, {
    attempt: run.attempt,
    kind: 'marketing',
    message: (sender) => ({
      fromName: teamName || null,
      html: rendered.html,
      messageId: `contact-marketing-${submission.id}@${mailboxDomainOf(sender.connection.address)}`,
      subject: rendered.subject,
      text: rendered.text,
      to: [to],
    }),
    owner: {
      organizationId: submission.form.organizationId,
      senderConnectionId: submission.form.notifyConnectionId,
      teamId: submission.form.teamId,
    },
    submissionId: submission.id,
  })
  if (outcome === 'later') {
    const retry = submissionRetryError(run.attempt, 'marketing_not_now')
    if (retry) throw retry
  }
}

import { randomUUID } from 'node:crypto'

import {
  MailDialError,
  MailWireError,
  normalizeOutboundAddress,
  sendFromMailbox,
  SmtpError,
  type OutboundEmail,
} from '@nessie/agent-mail'
import type { PrismaClient } from '@prisma/client'
import {
  readCurrentUoaSelfProfile,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
  type EncryptionKeyRingInput,
  type UoaAssuranceResolver,
} from '@nessie/runtime'
import type { AuthorizedActionContext, NewsletterTestResult, UiLanguage } from '@nessie/schemas'
import {
  buildNewsletterMessage,
  loadNewsletterCampaign,
  mailboxConnectionTestFailure,
  mailboxDialOptions,
  mailboxEndpointsFor,
  MailboxCredentialMissingError,
  markMailboxNeedsReauthorization,
  newsletterCampaignContent,
  NewsletterError,
  requireNewsletterTestable,
  type MailboxConnectionRow,
  type NewsletterScope,
} from '@nessie/team-admin'

import { requestUoaReadOf } from '../../request-uoa-read.js'
import { buildNewsletterSendContext, type NewsletterSendContextDeps } from './send-context.js'

/**
 * A test: the email as it will arrive, sent to the person asking at their own
 * address through the campaign's mailbox (docs/standards/newsletter.md →
 * "Sending"). It is built by the function every recipient's copy is built by,
 * with nobody to count, so its footer's links lead nowhere and it is not a
 * recipient of anything.
 */

/** Hands one message to a team mailbox's mail server. Tests put a mailbox that keeps it here. */
export type NewsletterMailboxDeliver = (
  connection: MailboxConnectionRow,
  email: Omit<OutboundEmail, 'fromAddress'>,
) => Promise<void>

export const createNewsletterMailboxDeliver = (
  prisma: PrismaClient,
  encryptionKeyRing: EncryptionKeyRingInput,
): NewsletterMailboxDeliver => async (connection, email) => {
  await sendFromMailbox(await mailboxEndpointsFor(prisma, connection, encryptionKeyRing), email, mailboxDialOptions())
}

/** A mail server or its sign-in said no, as opposed to this code being wrong. */
const isMailFailure = (error: unknown): boolean =>
  error instanceof MailboxCredentialMissingError || error instanceof SmtpError
  || error instanceof MailDialError || error instanceof MailWireError
  || mailboxConnectionTestFailure(error) === 'server_unavailable'

export type NewsletterTestDeps = NewsletterSendContextDeps & {
  deliver: NewsletterMailboxDeliver
  uoaAssuranceResolver?: UoaAssuranceResolver
}

const testAddress = async (deps: NewsletterTestDeps, actor: AuthorizedActionContext, userId: string) => {
  const person = await deps.prisma.user.findUnique({ where: { id: userId }, select: { email: true, uoaSub: true } })
  const identity = actor.actionContext.uoaIdentity
  if (!identity && !person?.uoaSub) return normalizeOutboundAddress(person?.email)
  if (!identity || identity.subject !== person?.uoaSub) return null
  try {
    const profile = await readCurrentUoaSelfProfile(identity, {
      assuranceResolver: deps.uoaAssuranceResolver, uoaReadScope: requestUoaReadOf(actor),
    })
    return normalizeOutboundAddress(profile.email)
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError || error instanceof UoaOrgRequestUnavailableError) {
      throw new NewsletterError('NEWSLETTER_NOT_READY', 'Your current sign-in email could not be confirmed')
    }
    throw error
  }
}

export const sendNewsletterTest = async (
  deps: NewsletterTestDeps,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  input: { adminOrigin: string; apiOrigin: string; campaignId: string; language: UiLanguage },
): Promise<NewsletterTestResult> => {
  const { prisma } = deps
  const campaign = await loadNewsletterCampaign(prisma, scope, input.campaignId)
  const sender = await requireNewsletterTestable(prisma, scope, campaign)
  // The address the session's own person signs in as; a test never goes anywhere a request names.
  const to = await testAddress(deps, actor, scope.userId)
  if (!to) throw new NewsletterError('NEWSLETTER_TEST_NO_ADDRESS', 'Your account has no email address to send a test to')

  const sendContext = await buildNewsletterSendContext(deps, actor, scope, {
    apiOrigin: input.apiOrigin, campaign, language: input.language,
  })
  const message = buildNewsletterMessage({
    campaign: {
      content: newsletterCampaignContent(campaign),
      fromName: campaign.fromName,
      previewText: campaign.previewText,
      subject: campaign.subject,
    },
    origins: { admin: input.adminOrigin, api: input.apiOrigin },
    recipient: null,
    secret: deps.authSecret,
    sendContext,
    sender: { address: sender.address },
    to,
  // Not the form a recipient's copy goes out under, so a bounce of a test names no recipient.
  }, `nl-test-${randomUUID()}@${sender.address.split('@')[1]?.toLowerCase() || 'localhost'}`)
  try {
    await deps.deliver(sender, message)
  } catch (error) {
    if (!isMailFailure(error)) throw error
    // The same consequence a rejected sign-in has anywhere else mail is sent from this mailbox.
    if (error instanceof MailboxCredentialMissingError || mailboxConnectionTestFailure(error) === 'credential_rejected') {
      await markMailboxNeedsReauthorization(prisma, sender.id, sender)
    }
    throw new NewsletterError('NEWSLETTER_SENDER_UNAVAILABLE', 'The mailbox could not send the test')
  }
  return { sentTo: to }
}

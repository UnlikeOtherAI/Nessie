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
import type { EncryptionKeyRingInput } from '@nessie/runtime'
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
  type LiveTeamPeopleInput,
  type LiveTeamPersonWithName,
  listLiveTeamPeopleWithNames,
} from '@nessie/team-admin'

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
  readTeamPeople?: typeof listLiveTeamPeopleWithNames
}

export const newsletterTestRecipientAddress = async (
  readTeamPeople: (input: LiveTeamPeopleInput) => Promise<LiveTeamPersonWithName[]>,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
): Promise<string | null> => {
  const people = await readTeamPeople({
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    userId: scope.userId,
    ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
  })
  return normalizeOutboundAddress(people.find((person) => person.userId === scope.userId)?.email)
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
  // A test goes only to the requester's address from this team's current authority.
  const to = await newsletterTestRecipientAddress(
    (input) => (deps.readTeamPeople ?? listLiveTeamPeopleWithNames)(prisma, input), actor, scope,
  )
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

import type { PrismaClient } from '@prisma/client'
import {
  classifySmtpRefusal,
  openMailboxSendSession,
  type MailboxDelivery,
  type MailboxSendSession,
  type SmtpError,
} from '@nessie/agent-mail'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  NEWSLETTER_SEND_FAILURES,
  NewsletterEmailDocumentSchema,
  NewsletterSendContextSchema,
  type NewsletterSendJob,
} from '@nessie/schemas'
import {
  NEWSLETTER_SEND_INTERVAL_MS,
  addNewsletterSuppression,
  buildNewsletterMessage,
  enqueueNewsletterSend,
  mailboxDialOptions,
  newsletterMessageId,
  newsletterSkippedEmails,
  normalizeNewsletterEmail,
  type NewsletterMessageInput,
} from '@nessie/team-admin'

import { completeCampaign, pauseCampaign, readCampaignProgress, type CampaignPause } from './campaign.js'
import {
  NEWSLETTER_BATCH_SIZE,
  NEWSLETTER_BODY_ANSWER_TIMEOUT_MS,
  NEWSLETTER_MAIL_READ_TIMEOUT_MS,
  NEWSLETTER_REFUSALS_IN_A_ROW,
} from './pacing.js'
import {
  claimRecipients,
  dropSkippedRecipients,
  releaseRecipients,
  settleRecipient,
  settleStaleClaims,
  stampRecipient,
  type ClaimedRecipient,
} from './recipients.js'
import {
  SENDER_NEEDS_A_PERSON,
  pauseForSessionFailure,
  resolveNewsletterSender,
  type NewsletterSender,
} from './sender.js'

/**
 * One `newsletter.send` job: one batch of one campaign through the team's own
 * mailbox, then the next job or the end (docs/standards/newsletter.md →
 * "Sending").
 *
 * The order is claim, then sign in, then send, then settle, and each row is
 * settled from the server's own answer before the next is begun, so at any
 * instant at most one email's fate is in the air. Nothing here retries a
 * message: a row leaves a batch sent, bounced, failed, or — only when no
 * server was offered it, or one refused it without settling it — back in
 * `pending` for a later batch. The job itself may run twice (a lost ack, a
 * lease taken over); the claims are what make that harmless
 * (horizontal-scaling invariant 3).
 */

export type NewsletterSendDeps = {
  prisma: PrismaClient
  encryptionSecret: EncryptionKeyRingInput
  /** Read per job: a deployment that cannot build an email's links fails the job before any row is claimed. */
  origins: () => NewsletterMessageInput['origins']
  /** Signs each recipient's token: the secret the public routes verify with. */
  secret: string
  /** The transport boundary. The claims and settlements around it are never injected. */
  openSession?: typeof openMailboxSendSession
}

type Campaign = {
  id: string
  listId: string | null
  organizationId: string
  teamId: string
}

const PROVIDER_SAID_NOT_NOW: CampaignPause = { reason: 'providerLimit', wait: 'growing' }
const MAILBOX_OUT_OF_REACH: CampaignPause = { reason: 'senderUnavailable', wait: 'growing' }

/** The server's reply for the team's report: bounded, and never a control character. */
const serverWords = (refusal: SmtpError): string =>
  [...(refusal.reply ?? refusal.message)].filter((char) => char >= ' ').join('').slice(0, 500)

/** Untouched rows go back as they came: one whose first turn was refused keeps that mark. */
const releaseUntouched = async (prisma: PrismaClient, rows: ClaimedRecipient[]): Promise<void> => {
  const claimedAt = rows[0]?.claimedAt
  if (!claimedAt) return
  for (const refused of [false, true]) {
    await releaseRecipients(prisma, {
      claimedAt, ids: rows.filter((row) => row.triedBefore === refused).map((row) => row.id), refused,
    })
  }
}

/**
 * The second look at the skip list, as each row is claimed: somebody who
 * unsubscribed between Schedule and the send is not written to.
 */
const withoutSkipped = async (
  prisma: PrismaClient,
  campaign: Campaign,
  claimed: ClaimedRecipient[],
): Promise<ClaimedRecipient[]> => {
  const claimedAt = claimed[0]?.claimedAt
  if (!claimedAt) return []
  const skipped = await newsletterSkippedEmails(prisma, {
    emails: claimed.map((row) => row.email), listId: campaign.listId, teamId: campaign.teamId,
  })
  if (skipped.size === 0) return claimed
  const reasonFor = (row: ClaimedRecipient) => skipped.get(normalizeNewsletterEmail(row.email))
  await prisma.$transaction(async (tx) => {
    for (const kind of ['unsubscribed', 'bounced'] as const) {
      const ids = claimed.filter((row) => reasonFor(row) === kind).map((row) => row.id)
      await dropSkippedRecipients(tx, { campaignId: campaign.id, claimedAt, ids, kind })
    }
  })
  return claimed.filter((row) => !reasonFor(row))
}

type Settled = { accepted: boolean; pause: CampaignPause | null; refused: boolean; sessionOpen: boolean }

/** One row, from the server's answer. A refusal that settles nothing sends the row to the back of the line once. */
const settleDelivery = async (
  prisma: PrismaClient,
  campaign: Campaign,
  row: ClaimedRecipient,
  messageId: string,
  delivery: MailboxDelivery,
): Promise<Settled> => {
  const carryOn: Settled = { accepted: false, pause: null, refused: false, sessionOpen: true }
  if (delivery.outcome === 'accepted') {
    await settleRecipient(prisma, row, messageId, { to: 'sent' })
    return { ...carryOn, accepted: true }
  }
  if (delivery.outcome === 'invalid') {
    await settleRecipient(prisma, row, messageId, { failure: NEWSLETTER_SEND_FAILURES.addressInvalid, to: 'failed' })
    return carryOn
  }
  if (delivery.outcome === 'unknown') {
    // The body left and no answer came back. Delivered or not, it is never sent again.
    await settleRecipient(prisma, row, messageId, { failure: NEWSLETTER_SEND_FAILURES.outcomeUnknown, to: 'failed' })
    return { ...carryOn, pause: MAILBOX_OUT_OF_REACH, sessionOpen: false }
  }
  const refusal = classifySmtpRefusal(delivery.error)
  const failure = serverWords(delivery.error)
  const answered: Settled = { ...carryOn, sessionOpen: delivery.sessionOpen }
  if (refusal === 'recipientGone') {
    await prisma.$transaction(async (tx) => {
      if (!await settleRecipient(tx, row, messageId, { bounce: 'hard', failure, to: 'bounced' })) return
      await addNewsletterSuppression(tx, {
        authorityId: row.authorityId, campaignId: campaign.id, email: row.email, kind: 'bounced', listId: null,
        organizationId: campaign.organizationId, providerRecordId: row.providerRecordId, teamId: campaign.teamId,
      })
    })
    return answered
  }
  if (refusal === 'recipientUnavailable') {
    await settleRecipient(prisma, row, messageId, { bounce: 'soft', failure, to: 'bounced' })
    return answered
  }
  // Refused, and nothing in the reply says the address is at fault: it may be
  // the sender's limit. The row is neither bounced nor suppressed. Its first
  // such turn puts it behind everyone not yet tried; its second settles it, so
  // no address can be asked about for ever.
  if (row.triedBefore) await settleRecipient(prisma, row, messageId, { failure, to: 'failed' })
  else await releaseRecipients(prisma, { claimedAt: row.claimedAt, ids: [row.id], refused: true })
  return { ...answered, pause: refusal === 'notNow' ? PROVIDER_SAID_NOT_NOW : null, refused: true }
}

/** Sends the claimed rows over one session, in order, and answers with the pause the batch ended in, if any. */
const deliverBatch = async (
  deps: NewsletterSendDeps,
  input: {
    campaign: Campaign
    message: Omit<NewsletterMessageInput, 'recipient' | 'to'>
    rows: ClaimedRecipient[]
    sender: NewsletterSender
    session: MailboxSendSession
    signal: AbortSignal
  },
): Promise<CampaignPause | null> => {
  const { prisma } = deps
  const waiting = [...input.rows]
  let refusedInARow = 0
  let pause: CampaignPause | null = null
  try {
    // A drain or a lost lock stops the batch between two messages: the one in
    // flight is settled, the rest go back (horizontal-scaling invariant 6).
    while (waiting.length > 0 && !pause && !input.signal.aborted) {
      const row = waiting[0]!
      const messageId = newsletterMessageId(row.id, input.sender.connection.address)
      const message = buildNewsletterMessage({ ...input.message, recipient: { id: row.id }, to: row.email }, messageId)
      // From the next line on the row may reach a mail server, so it carries
      // its Message-ID first — and a claim that is no longer ours sends nothing.
      if (!await stampRecipient(prisma, row, messageId)) break
      let delivery: MailboxDelivery
      try {
        delivery = await input.session.deliver(message)
      } catch {
        // The connection failed before the body left: nothing was delivered,
        // so the row stays in `waiting` and goes back with the rest.
        pause = MAILBOX_OUT_OF_REACH
        break
      }
      waiting.shift()
      const settled = await settleDelivery(prisma, input.campaign, row, messageId, delivery)
      refusedInARow = settled.accepted ? 0 : refusedInARow + Number(settled.refused)
      pause = settled.pause ?? (refusedInARow >= NEWSLETTER_REFUSALS_IN_A_ROW ? PROVIDER_SAID_NOT_NOW : null)
      if (!settled.sessionOpen) break
    }
  } finally {
    await releaseUntouched(prisma, waiting)
  }
  return pause
}

const sendClaimedBatch = async (
  deps: NewsletterSendDeps,
  campaignId: string,
  signal: AbortSignal,
): Promise<void> => {
  const { prisma } = deps
  const campaign = await prisma.newsletterCampaign.findUnique({
    where: { id: campaignId },
    select: {
      content: true, fromName: true, id: true, listId: true, organizationId: true, previewText: true,
      sendContext: true, senderConnectionId: true, subject: true, teamId: true,
    },
  })
  if (!campaign) return
  const message = {
    campaign: {
      content: NewsletterEmailDocumentSchema.parse(campaign.content),
      fromName: campaign.fromName,
      previewText: campaign.previewText,
      subject: campaign.subject,
    },
    origins: deps.origins(),
    secret: deps.secret,
    sendContext: NewsletterSendContextSchema.parse(campaign.sendContext),
  }
  const sender = await resolveNewsletterSender(prisma, campaign, deps.encryptionSecret)
  if (!sender) {
    await pauseCampaign(prisma, campaignId, SENDER_NEEDS_A_PERSON)
    return
  }
  const rows = await withoutSkipped(prisma, campaign, await claimRecipients(prisma, campaignId, NEWSLETTER_BATCH_SIZE))
  if (rows.length === 0) return

  let session: MailboxSendSession
  try {
    session = await (deps.openSession ?? openMailboxSendSession)(sender.endpoints, {
      bodyAnswerTimeoutMs: NEWSLETTER_BODY_ANSWER_TIMEOUT_MS,
      timeoutMs: Math.min(mailboxDialOptions().timeoutMs, NEWSLETTER_MAIL_READ_TIMEOUT_MS),
    })
  } catch (error) {
    await releaseUntouched(prisma, rows)
    await pauseCampaign(prisma, campaignId, await pauseForSessionFailure(prisma, sender.connection, error))
    return
  }
  let pause: CampaignPause | null
  try {
    pause = await deliverBatch(deps, {
      campaign, message: { ...message, sender: { address: sender.connection.address } }, rows, sender, session, signal,
    })
  } finally {
    session.close()
  }
  // A pause holds back the rows still waiting. With none left there is nothing to hold, and the campaign can end.
  if (pause && (await readCampaignProgress(prisma, campaignId))?.hasPending) {
    await pauseCampaign(prisma, campaignId, pause)
  }
}

export const sendNewsletterBatch = async (
  deps: NewsletterSendDeps,
  job: NewsletterSendJob,
  context: { signal: AbortSignal },
): Promise<void> => {
  const { prisma } = deps
  const { campaignId } = job
  await settleStaleClaims(prisma, campaignId, NEWSLETTER_SEND_FAILURES.outcomeUnknown)
  const before = await readCampaignProgress(prisma, campaignId)
  if (!before || before.status !== 'sending' || before.paused) return
  if (before.hasPending) await sendClaimedBatch(deps, campaignId, context.signal)

  const after = await readCampaignProgress(prisma, campaignId)
  // A pause queued the job that ends it, in the transaction that set it.
  if (!after || after.status !== 'sending' || after.paused) return
  if (!after.hasPending && !after.hasClaimed && await completeCampaign(prisma, campaignId)) return
  // Rows are waiting, or another worker still holds some: look again in a minute.
  await enqueueNewsletterSend(prisma, { campaignId, delayMs: NEWSLETTER_SEND_INTERVAL_MS })
}

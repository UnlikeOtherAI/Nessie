import type { PrismaClient } from '@prisma/client'
import {
  classifySmtpRefusal,
  openMailboxSendSession,
  type MailboxDelivery,
  type MailboxSendSession,
  type SmtpError,
} from '@nessie/agent-mail'
import { QueueRetryAfterError, type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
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
  newsletterSenderBinding,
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
  type ClaimedRecipient,
} from './recipients.js'
import {
  SENDER_NEEDS_A_PERSON,
  pauseForSessionFailure,
  resolveNewsletterSender,
  type NewsletterSender,
} from './sender.js'
import { prepareNewsletterCampaignAuthority, canUseNewsletterCampaignSource, stampAuthorizedNewsletterRecipient,
  loadNewsletterCampaignSource, pauseNewsletterAuthorization, type NewsletterCampaignSource }
  from './campaign-authority.js'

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
  humanAuthorityAdmission?: HumanAuthorityAdmission
  prisma: PrismaClient
  encryptionSecret: EncryptionKeyRingInput
  /** Read per job: a deployment that cannot build an email's links fails the job before any row is claimed. */
  origins: () => NewsletterMessageInput['origins']
  /** Signs each recipient's token: the secret the public routes verify with. */
  secret: string
  /** The transport boundary. The claims and settlements around it are never injected. */
  openSession?: typeof openMailboxSendSession
}

type Campaign = NewsletterCampaignSource & {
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
  const isSkipped = (row: ClaimedRecipient) => skipped.has(normalizeNewsletterEmail(row.email))
  await dropSkippedRecipients(prisma, {
    campaignId: campaign.id, claimedAt, ids: claimed.filter(isSkipped).map((row) => row.id),
  })
  return claimed.filter((row) => !isSkipped(row))
}

/** `refused` is any "no" a server answered about this message; three in a row stop a batch. */
type Settled = { accepted: boolean; pause: CampaignPause | null; refused: boolean; sessionOpen: boolean }

/**
 * One row, from the server's answer. A refusal that settles nothing sends the
 * row to the back of the line once.
 */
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
  // Every "no" counts towards three in a row, whatever it says: a server that
  // answers everybody alike is answering about the sender, and must not be
  // able to work through the list one settled recipient at a time.
  const answered: Settled = { ...carryOn, refused: true, sessionOpen: delivery.sessionOpen }
  if (refusal === 'recipientGone') {
    await prisma.$transaction(async (tx) => {
      if (!await settleRecipient(tx, row, messageId, { failure, to: 'bounced' })) return
      await addNewsletterSuppression(tx, {
        authorityId: row.authorityId, campaignId: campaign.id, email: row.email, kind: 'bounced', listId: null,
        organizationId: campaign.organizationId, providerRecordId: row.providerRecordId, teamId: campaign.teamId,
      })
    })
    return answered
  }
  if (refusal === 'recipientUnavailable') {
    // The mailbox would not take it now — full, or busy. The message never
    // left, so it is not `sent`; the soft mark says why, and nothing is skipped.
    await settleRecipient(prisma, row, messageId, { bounce: 'soft', failure, to: 'failed' })
    return answered
  }
  // Refused, and nothing in the reply says the address is at fault: it may be
  // the sender's limit. The row is neither bounced nor suppressed. Its first
  // such turn puts it behind everyone not yet tried; its second settles it, so
  // no address can be asked about for ever.
  if (row.triedBefore) await settleRecipient(prisma, row, messageId, { failure, to: 'failed' })
  else await releaseRecipients(prisma, { claimedAt: row.claimedAt, ids: [row.id], refused: true })
  return { ...answered, pause: refusal === 'notNow' ? PROVIDER_SAID_NOT_NOW : null }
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
      const messageId = newsletterMessageId(row.attemptId, input.sender.connection.address)
      const message = buildNewsletterMessage({ ...input.message, recipient: { id: row.id }, to: row.email }, messageId)
      // From the next line on the row may reach a mail server, so it carries
      // its Message-ID first — and a claim that is no longer ours sends nothing.
      const stamp = await stampAuthorizedNewsletterRecipient(prisma, input.campaign,
        deps.humanAuthorityAdmission, row, messageId)
      if (stamp !== 'allowed') {
        if (stamp !== 'stale') await pauseNewsletterAuthorization(prisma, input.campaign, stamp)
        break
      }
      let delivery: MailboxDelivery
      try {
        delivery = await input.session.deliver(message)
      } catch {
        // The connection failed before the body left, so nothing was
        // delivered. In case it is this address the connection keeps failing
        // on, the row goes behind everyone not yet tried, and its second such
        // turn settles it: no row can stand at the front of the line for ever.
        waiting.shift()
        if (row.triedBefore) {
          await settleRecipient(prisma, row, messageId, { failure: NEWSLETTER_SEND_FAILURES.connectionLost, to: 'failed' })
        } else await releaseRecipients(prisma, { claimedAt: row.claimedAt, ids: [row.id], refused: true })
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
  authorityEpochId: string,
  signal: AbortSignal,
): Promise<void> => {
  const { prisma } = deps
  const stored = await prisma.newsletterCampaign.findUnique({
    where: { id: campaignId },
    select: {
      content: true, fromName: true, id: true, listId: true, organizationId: true, previewText: true,
      sendContext: true, senderConnectionId: true, subject: true, teamId: true,
      sentByUserId: true, sendActorContext: true,
    },
  })
  const source = await loadNewsletterCampaignSource(prisma, campaignId, authorityEpochId)
  if (!stored || !source) return
  const campaign = { ...stored, ...source }
  const authority = await prepareNewsletterCampaignAuthority(prisma, campaign, deps.humanAuthorityAdmission)
  if (authority?.decision.status !== 'allowed') {
    await pauseNewsletterAuthorization(prisma, campaign,
      authority?.decision.status === 'unavailable' || authority?.decision.status === 'expired'
        ? 'unavailable' : 'required')
    return
  }
  const mailbox = campaign.senderConnectionId ? await prisma.mailboxConnection.findFirst({ where: {
    id: campaign.senderConnectionId, organizationId: campaign.organizationId, teamId: campaign.teamId,
    clientsOnly: false, status: 'active',
  }, select: { id: true } }) : null
  if (!mailbox) { await pauseCampaign(prisma, campaignId, SENDER_NEEDS_A_PERSON, authorityEpochId); return }
  if (!await canUseNewsletterCampaignSource(prisma, campaign, authority)) {
    await pauseNewsletterAuthorization(prisma, campaign, 'required')
    return
  }
  await prisma.newsletterCampaign.updateMany({ where: { id: campaignId, currentSendAuthorityId: authorityEpochId,
    authorizationPause: 'unavailable' }, data: { authorizationPause: null } })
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
    await pauseCampaign(prisma, campaignId, SENDER_NEEDS_A_PERSON, authorityEpochId)
    return
  }
  if (campaign.senderBinding ? newsletterSenderBinding(sender.connection) !== campaign.senderBinding
    : !campaign.allowLegacySenderBinding) {
    await pauseNewsletterAuthorization(prisma, campaign, 'required')
    return
  }
  const claimed = await claimRecipients(prisma, campaignId, NEWSLETTER_BATCH_SIZE, authorityEpochId)
  const rows = await withoutSkipped(prisma, campaign, claimed)
  if (rows.length === 0) return

  let session: MailboxSendSession
  try {
    session = await (deps.openSession ?? openMailboxSendSession)(sender.endpoints, {
      bodyAnswerTimeoutMs: NEWSLETTER_BODY_ANSWER_TIMEOUT_MS,
      timeoutMs: Math.min(mailboxDialOptions().timeoutMs, NEWSLETTER_MAIL_READ_TIMEOUT_MS),
    })
  } catch (error) {
    await releaseUntouched(prisma, rows)
    const pause = await pauseForSessionFailure(prisma, sender.connection, error)
    await pauseCampaign(prisma, campaignId, pause, authorityEpochId)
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
    await pauseCampaign(prisma, campaignId, pause, authorityEpochId)
  }
}

export const sendNewsletterBatch = async (
  deps: NewsletterSendDeps,
  job: NewsletterSendJob,
  context: { signal: AbortSignal },
): Promise<void> => {
  const { prisma } = deps
  const { campaignId } = job
  const source = await loadNewsletterCampaignSource(prisma, campaignId, job.authorityEpochId)
  if (!source) return
  const authorityEpochId = source.authorityEpochId
  await settleStaleClaims(prisma, campaignId, NEWSLETTER_SEND_FAILURES.outcomeUnknown)
  const before = await readCampaignProgress(prisma, campaignId)
  if (!before || before.status !== 'sending' || before.authorizationPause === 'required'
    || before.currentSendAuthorityId !== authorityEpochId) return
  if (before.pausedForMs > 0) {
    // A job that arrives inside a pause waits it out rather than ending. The
    // pause queued a job of its own, but a second pause set in the same minute
    // carries its job under the first's key, so this one may be the only job
    // left that falls after the later pause.
    throw new QueueRetryAfterError('The newsletter campaign is paused.', Math.ceil(before.pausedForMs) + 1_000,
      { reason: 'newsletter_paused' })
  }
  if (before.hasPending) await sendClaimedBatch(deps, campaignId, authorityEpochId, context.signal)

  const after = await readCampaignProgress(prisma, campaignId)
  // A pause queued the job that ends it, in the transaction that set it.
  if (!after || after.status !== 'sending' || after.pausedForMs > 0 || after.authorizationPause === 'required'
    || after.currentSendAuthorityId !== authorityEpochId) return
  if (!after.hasPending && !after.hasClaimed && await completeCampaign(prisma, campaignId, authorityEpochId)) return
  // Rows are waiting, or another worker still holds some: look again in a minute.
  await enqueueNewsletterSend(prisma, { campaignId, authorityEpochId, delayMs: NEWSLETTER_SEND_INTERVAL_MS })
}

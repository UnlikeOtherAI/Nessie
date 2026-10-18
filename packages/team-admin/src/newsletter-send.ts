import { Prisma, type PrismaClient } from '@prisma/client'
import { localAdminOrigin } from '@nessie/config'
import { enqueueQueueJob } from '@nessie/db'
import { NEWSLETTER_SEND_TOPIC } from '@nessie/schemas'

/**
 * What a send shares between whoever admits it and the worker that carries it
 * out: the origins an email's own addresses are built on, queueing a
 * campaign's next batch, and taking a scheduled campaign back to a draft
 * (docs/standards/newsletter.md → "Sending").
 */

/**
 * The public origins of a sent email's own addresses: the API's for the open
 * pixel, the counted links and the one-click unsubscribe, the admin's for the
 * unsubscribe page. One reading for the worker's sender and the API's test
 * send, so a test is the email. Outside local mode both must be configured:
 * an email whose way out leads to nobody's machine is not sent.
 */
export const newsletterOrigins = (
  config: { api: { port: number; publicUrl?: string | undefined }; mode: string },
  env: NodeJS.ProcessEnv = process.env,
): { admin: string; api: string } => {
  // The admin's address as the Clients sign-in returns read it (`commsAdminBaseUrl`).
  const admin = (env.NESSIE_ADMIN_PUBLIC_URL ?? env.NESSIE_ADMIN_ORIGIN) || null
  const api = config.api.publicUrl || null
  if (config.mode !== 'local' && (!admin || !api)) {
    throw new Error('Newsletters need NESSIE_API_PUBLIC_URL and NESSIE_ADMIN_PUBLIC_URL: every email links to both.')
  }
  const trimmed = (origin: string): string => origin.replace(/\/+$/, '')
  return {
    admin: trimmed(admin ?? localAdminOrigin()),
    api: trimmed(api ?? `http://localhost:${config.api.port}`),
  }
}

/**
 * A campaign sends one batch per interval, and the interval is the queue key:
 * every job is named by the minute it is due in, so two enqueues for the same
 * minute — a second replica, a sweep beside a live chain — are one job, and a
 * campaign cannot be sent faster than this however many things ask
 * (horizontal-scaling invariant 3, a window-bucketed key).
 */
export const NEWSLETTER_SEND_INTERVAL_MS = 60_000

/**
 * Queues the campaign's next batch `delayMs` from now. The minute is worked
 * out on the database's clock, beside the job's own due time, so replicas
 * whose clocks disagree still name the same job. Every job pins the immutable
 * authority epoch and its minute, so an older source cannot adopt a successor.
 */
export const enqueueNewsletterSend = async (
  db: Pick<PrismaClient, '$executeRaw' | '$queryRaw'>,
  input: { campaignId: string; authorityEpochId?: string; delayMs?: number },
): Promise<boolean> => {
  const delayMs = Math.max(0, Math.trunc(input.delayMs ?? 0))
  const [due] = await db.$queryRaw<Array<{ bucket: bigint }>>(Prisma.sql`
    SELECT floor((extract(epoch FROM now()) * 1000 + ${delayMs}) / ${NEWSLETTER_SEND_INTERVAL_MS})::bigint AS bucket
  `)
  if (!due) throw new Error('The database did not answer with its clock.')
  return enqueueQueueJob(db, {
    delayMs,
    idempotencyKey: `newsletter-send:${input.campaignId}:${input.authorityEpochId ?? 'legacy'}:${due.bucket}`,
    payload: { campaignId: input.campaignId,
      ...(input.authorityEpochId ? { authorityEpochId: input.authorityEpochId } : {}) },
    topic: NEWSLETTER_SEND_TOPIC,
  })
}

/**
 * A scheduled campaign becomes a draft again, and the audience its schedule
 * fixed goes with the schedule: the recipients were who was on the list, read
 * as the person who scheduled it, and neither holds once it is not going out.
 * Answers false when the campaign is no longer scheduled.
 */
export const returnScheduledNewsletterToDraft = async (
  tx: Prisma.TransactionClient,
  campaignId: string,
): Promise<boolean> => {
  // Recipient rows before the campaign's, the order every newsletter write takes them in.
  await tx.$queryRaw(Prisma.sql`
    SELECT count(*)::int AS locked FROM (
      SELECT 1 FROM newsletter_recipients WHERE campaign_id = ${campaignId}::uuid FOR UPDATE
    ) rows
  `)
  const returned = await tx.newsletterCampaign.updateMany({
    where: { id: campaignId, status: 'scheduled' },
    data: {
      audienceProgress: Prisma.DbNull,
      audienceState: 'none',
      recipientCount: 0,
      scheduledFor: null,
      sendContext: Prisma.DbNull,
      sendActorContext: Prisma.DbNull,
      sentByUserId: null, authorizationPause: null,
      status: 'draft',
    },
  })
  if (returned.count !== 1) return false
  await tx.newsletterRecipient.deleteMany({ where: { campaignId } })
  return true
}

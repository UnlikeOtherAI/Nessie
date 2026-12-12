import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob, queueJobLiveSql } from '@nessie/db'
import {
  CONTACT_FORM_SUBMITTED_TOPIC,
  NEWSLETTER_CONSENT_WRITE_TOPIC,
  NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
} from '@nessie/schemas'

/**
 * A queue's finite attempt budget must not strand an accepted public form.
 * Recover only a dead job whose row still needs that exact work, and only
 * when no live job exists. The ten-minute key bounds repeated failures and
 * makes concurrent worker sweeps enqueue the same replacement once.
 */
const RECOVERY_BUCKET_MS = 10 * 60_000
const RECOVERY_BATCH = 50
const INTAKE_MAX_ATTEMPTS = 20

type DeadJob = { bucket: bigint; id: string; payload: Prisma.JsonValue }

const revive = async (prisma: PrismaClient, topic: string, jobs: DeadJob[]): Promise<void> => {
  for (const job of jobs) {
    await enqueueQueueJob(prisma, {
      idempotencyKey: `${topic}:${job.id}:recover:${job.bucket}`,
      maxAttempts: INTAKE_MAX_ATTEMPTS,
      payload: job.payload,
      topic,
    })
  }
}

export const reviveStrandedPublicIntake = async (prisma: PrismaClient): Promise<void> => {
  const confirmations = await prisma.$queryRaw<DeadJob[]>(Prisma.sql`
    SELECT DISTINCT ON (s.id) s.id, j.payload,
      floor(extract(epoch FROM now()) * 1000 / ${RECOVERY_BUCKET_MS})::bigint AS bucket
    FROM newsletter_signups s
    JOIN queue_jobs j ON j.topic = ${NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC}
      AND j.status = 'dead' AND j.payload->>'signupId' = s.id::text
      AND j.payload->>'count' = s.confirmation_count::text
    WHERE s.state = 'pending' AND s.confirmation_sent_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM queue_jobs live
        WHERE live.topic = ${NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC}
          AND live.payload->>'signupId' = s.id::text
          AND live.payload->>'count' = s.confirmation_count::text
          AND ${queueJobLiveSql('live')}
      )
    ORDER BY s.id, j.enqueued_at DESC
    LIMIT ${RECOVERY_BATCH}
  `)
  await revive(prisma, NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC, confirmations)

  const consent = await prisma.$queryRaw<DeadJob[]>(Prisma.sql`
    SELECT DISTINCT ON (s.id) s.id, j.payload,
      floor(extract(epoch FROM now()) * 1000 / ${RECOVERY_BUCKET_MS})::bigint AS bucket
    FROM newsletter_signups s
    JOIN queue_jobs j ON j.topic = ${NEWSLETTER_CONSENT_WRITE_TOPIC}
      AND j.status = 'dead' AND j.payload->>'signupId' = s.id::text
      AND j.payload->>'state' = CASE WHEN s.state = 'pending' THEN 'not_confirmed' ELSE 'confirmed' END
    WHERE s.state IN ('pending', 'confirmed')
      AND (s.state = 'confirmed' OR s.authority_id IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM queue_jobs live
        WHERE live.topic = ${NEWSLETTER_CONSENT_WRITE_TOPIC}
          AND live.payload->>'signupId' = s.id::text
          AND ${queueJobLiveSql('live')}
      )
    ORDER BY s.id, j.enqueued_at DESC
    LIMIT ${RECOVERY_BATCH}
  `)
  await revive(prisma, NEWSLETTER_CONSENT_WRITE_TOPIC, consent)

  const submissions = await prisma.$queryRaw<DeadJob[]>(Prisma.sql`
    SELECT DISTINCT ON (s.id) s.id, j.payload,
      floor(extract(epoch FROM now()) * 1000 / ${RECOVERY_BUCKET_MS})::bigint AS bucket
    FROM contact_form_submissions s
    JOIN queue_jobs j ON j.topic = ${CONTACT_FORM_SUBMITTED_TOPIC}
      AND j.status = 'dead' AND j.payload->>'submissionId' = s.id::text
    WHERE (s.record_settled_at IS NULL OR (s.notified_at IS NULL AND s.notify_skipped IS NULL))
      AND NOT EXISTS (
        SELECT 1 FROM queue_jobs live
        WHERE live.topic = ${CONTACT_FORM_SUBMITTED_TOPIC}
          AND live.payload->>'submissionId' = s.id::text
          AND ${queueJobLiveSql('live')}
      )
    ORDER BY s.id, j.enqueued_at DESC
    LIMIT ${RECOVERY_BATCH}
  `)
  await revive(prisma, CONTACT_FORM_SUBMITTED_TOPIC, submissions)
}

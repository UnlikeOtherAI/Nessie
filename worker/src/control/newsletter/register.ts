import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  NEWSLETTER_CONSENT_WRITE_TOPIC,
  NEWSLETTER_SEND_TOPIC,
  NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
  NewsletterConsentWriteJobSchema,
  NewsletterSendJobSchema,
  NewsletterSignupConfirmationJobSchema,
} from '@nessie/schemas'
import { newsletterOrigins, type LivePersonDisplayResolver } from '@nessie/team-admin'

import type { WorkerIntegrationSubscriptionDeps } from '../../worker-runtime-types.js'
import type { DeepCrmSubjectCallFor } from './consent-deepcrm.js'
import { writeNewsletterConsent } from './consent-write.js'
import { NEWSLETTER_SUBSCRIBER_EMAIL_SWEEP_INTERVAL_MS,
  NEWSLETTER_SUBSCRIBER_NOTIFICATION_SWEEP_INTERVAL_MS, NEWSLETTER_SWEEP_INTERVAL_MS } from './pacing.js'
import { sendNewsletterBatch } from './send-batch.js'
import { sendNewsletterSignupConfirmation } from './signup-confirmation.js'
import { sweepNewsletterCampaigns } from './sweep.js'
import { dispatchSubscriberAlerts, materializeSubscriberAlerts, materializeSubscriberDigests,
  settleStaleSubscriberClaims } from './subscriber-alerts.js'

/**
 * A campaign's batches. The topic holds one job at a time in each worker: a
 * batch is one signed-in session on a team's mailbox, and the pace of a
 * campaign is its own queue key, not how many workers there are.
 */
export const registerNewsletterSendSubscription = (
  deps: Pick<WorkerIntegrationSubscriptionDeps,
    'abortSignal' | 'config' | 'encryptionKeyRing' | 'prisma' | 'subscribe' | 'humanAuthorityAdmission'>,
): void => {
  const { abortSignal, config, encryptionKeyRing, prisma, subscribe } = deps
  subscribe(
    NEWSLETTER_SEND_TOPIC,
    async (job, context) => {
      // The API verifies an email's links with this secret. A local install
      // that sets none gives the API one of its own that no worker can know,
      // so the job fails here, before a row is claimed, instead of sending
      // links that open nothing.
      const secret = config.auth.secret
      if (!secret) throw new Error('Newsletters need NESSIE_AUTH_SECRET: the links in every email are signed with it.')
      await sendNewsletterBatch({
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        encryptionSecret: encryptionKeyRing,
        origins: () => newsletterOrigins(config),
        prisma,
        secret,
      }, NewsletterSendJobSchema.parse(job.payload), context)
    },
    { signal: abortSignal },
  )
}

/**
 * A signup form's confirmation emails, one job per email. A form's mailbox
 * sends one message per job, so the topic takes the queue's default of one
 * job at a time in each worker.
 */
export const registerNewsletterSignupConfirmationSubscription = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'abortSignal' | 'config' | 'encryptionKeyRing' | 'prisma' | 'subscribe'>,
): void => {
  const { abortSignal, config, encryptionKeyRing, prisma, subscribe } = deps
  subscribe(
    NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC,
    async (job) => {
      // The API verifies the confirmation link with this secret; see the send subscription above.
      const secret = config.auth.secret
      if (!secret) throw new Error('Signup forms need NESSIE_AUTH_SECRET: the confirmation link is signed with it.')
      await sendNewsletterSignupConfirmation({
        encryptionSecret: encryptionKeyRing,
        origins: () => newsletterOrigins(config),
        prisma,
        secret,
      }, NewsletterSignupConfirmationJobSchema.parse(job.payload), { attempt: job.attempt, enqueuedAt: job.enqueuedAt })
    },
    { signal: abortSignal },
  )
}

/**
 * Marketing consent written into the team's CRM on the person's own act, one
 * job per act. DeepCRM is reached with a subject-attested call made for the
 * team (`deepCrmSubjectCall`). Historical HubSpot authorities refuse the write.
 */
export const registerNewsletterConsentWriteSubscription = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'abortSignal' | 'encryptionKeyRing' | 'prisma' | 'subscribe'> & {
    deepCrmSubjectCall: DeepCrmSubjectCallFor
  },
): void => {
  const { abortSignal, deepCrmSubjectCall, encryptionKeyRing, prisma, subscribe } = deps
  const secrets = createMcpSecretResolver(prisma, encryptionKeyRing)
  subscribe(
    NEWSLETTER_CONSENT_WRITE_TOPIC,
    async (job) => {
      await writeNewsletterConsent({
        deepCrmCall: deepCrmSubjectCall,
        prisma,
        resolveSecret: (ref) => secrets.resolve(ref),
      }, NewsletterConsentWriteJobSchema.parse(job.payload), { attempt: job.attempt })
    },
    { signal: abortSignal },
  )
}

/**
 * Every worker looks for due work on independent timers. Campaign work and
 * SMTP can take longer than the 07:00 notification minute, so neither holds
 * the notification guard. The sweep's writes are the claim; no leader is
 * required.
 */
export const startNewsletterSweep = (deps: {
  humanAuthorityAdmission?: HumanAuthorityAdmission
  personDisplays?: LivePersonDisplayResolver
  abortSignal: AbortSignal
  encryptionSecret: EncryptionKeyRingInput
  prisma: PrismaClient
}): { stop: () => void } => {
  const startLane = (intervalMs: number, label: string, run: () => Promise<unknown>): NodeJS.Timeout => {
    let running = false
    const timer = setInterval(() => {
      if (deps.abortSignal.aborted || running) return
      running = true
      void run().catch((error: unknown) => {
        console.error(`[worker.newsletter] ${label} sweep failed`, error)
      }).finally(() => { running = false })
    }, intervalMs)
    timer.unref()
    return timer
  }
  const campaignTimer = startLane(NEWSLETTER_SWEEP_INTERVAL_MS, 'campaign',
    () => sweepNewsletterCampaigns({ prisma: deps.prisma, humanAuthorityAdmission: deps.humanAuthorityAdmission }))
  const notificationTimer = startLane(NEWSLETTER_SUBSCRIBER_NOTIFICATION_SWEEP_INTERVAL_MS,
    'subscriber notification', async () => {
      await materializeSubscriberAlerts(deps.prisma)
      await materializeSubscriberDigests(deps.prisma, new Date(), 'notification')
      await settleStaleSubscriberClaims(deps.prisma)
      await dispatchSubscriberAlerts({ prisma: deps.prisma, humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
        encryptionSecret: deps.encryptionSecret }, new Date(), 'notification')
    })
  const emailTimer = startLane(NEWSLETTER_SUBSCRIBER_EMAIL_SWEEP_INTERVAL_MS,
    'subscriber email', async () => {
      await materializeSubscriberDigests(deps.prisma, new Date(), 'email')
      await dispatchSubscriberAlerts({ prisma: deps.prisma, humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
        encryptionSecret: deps.encryptionSecret }, new Date(), 'email')
    })
  return { stop: () => {
    clearInterval(campaignTimer)
    clearInterval(notificationTimer)
    clearInterval(emailTimer)
  } }
}

import { PERSONAL_SMS_REPLY_TOPIC } from '@nessie/team-admin'
import { isLedgerEndpoint } from '@nessie/runtime'
import { executePersonalSmsReply } from './control/personal-sms-reply.js'
import { createMetaGraphClient, readMetaAppConfig } from '@nessie/comms-meta'
import { createDeepCrmSubjectToolCall } from '@nessie/mcp-manage'
import {
  CLIENTS_SERVICE_START_JOB,
  COMMS_AGENT_WAKE_TOPIC,
  COMMS_ATTACHMENT_SYNC_TOPIC,
  CommsAttachmentSyncJobPayloadSchema,
  COMMS_META_HISTORY_TOPIC,
  COMMS_META_VERIFY_SWEEP_TOPIC,
  COMMS_META_VERIFY_TOPIC,
  COMMS_META_WEBHOOK_TOPIC,
  CommsAgentWakeJobPayloadSchema,
  CommsMetaHistoryJobPayloadSchema,
  CommsMetaVerifyJobPayloadSchema,
  CommsMetaWebhookJobPayloadSchema,
  NEWSLETTER_FOLLOW_UP_TOPIC,
  NewsletterFollowUpJobSchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { SMS_RECEIPT_TOPIC, processSmsReceipt, publishSmsReceiptRealtime } from '@nessie/team-admin'
import { SMS_FINANCIAL_RECOVERY_TOPIC, recoverSmsFinancialOperation } from '@nessie/team-admin'
import { SMS_INBOUND_FINANCIAL_TOPIC, recoverSmsInboundFinancialReceipt } from '@nessie/team-admin'
import { SMS_PREPAID_RETIRE_TOPIC, recoverSmsPrepaidRetirement } from '@nessie/team-admin'
import { resolveCommsSmsRuntime } from '@nessie/team-admin'
import { resolveWhatsAppRuntime, WHATSAPP_RECEIPT_TOPIC, processWhatsAppReceipt,
  publishWhatsAppReceiptRealtime } from '@nessie/team-admin'

import { wakeClientsConversation, queueClientsReplyRun, prepareClientsReplyAuthority } from './control/clients-reply-run.js'
import { importCommsMetaHistoryJob } from './control/comms-meta-history.js'
import { startClientsServiceRequest } from './control/clients-service-start.js'
import { sweepCommsMetaConnections, verifyCommsMetaConnection } from './control/comms-meta-verify.js'
import { processCommsMetaWebhookJob, type CommsMetaJobDeps } from './control/comms-meta-webhook.js'
import { syncCommsMessageAttachments } from './control/comms-attachments/sync.js'
import { registerContactFormSubscriptions } from './control/contact/register.js'
import { tellNewsletterFollowUp } from './control/newsletter/follow-up.js'
import {
  registerNewsletterConsentWriteSubscription,
  registerNewsletterSendSubscription,
  registerNewsletterSignupConfirmationSubscription,
} from './control/newsletter/register.js'
import type { DeepCrmConnection } from './run/deepcrm-transport.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

/** The verify sweep's payload: the 15-minute bucket its interval tick belongs to. */
export const CommsMetaVerifySweepJobPayloadSchema = z.object({ bucket: z.number().int().nonnegative() })

/**
 * Clients' Facebook and Instagram jobs. The Meta app is read once, here, and
 * its one Graph client serves every handler. Unconfigured, the four Meta
 * handlers still subscribe — a queued job is then settled rather than left for
 * ever — and return without doing anything. The agent wake needs no client.
 */
export const registerWorkerClientsSubscriptions = (
  deps: Pick<
    WorkerIntegrationSubscriptionDeps,
    'humanAuthorityAdmission' | 'uoaAssuranceResolver' | 'modelClient' | 'abortSignal' | 'config' | 'encryptionKeyRing' | 'fileService' | 'prisma' | 'subscribe' | 'realtimeTransport'
  > & { deepCrm: DeepCrmConnection },
): { metaConfigured: boolean } => {
  const { abortSignal, encryptionKeyRing, fileService, prisma, subscribe, realtimeTransport } = deps
  const state = readMetaAppConfig(process.env)
  if (state.status === 'partial') {
    console.warn(
      `[worker] Facebook and Instagram channels are off: ${state.missing.join(', ')} missing or invalid`,
    )
  }
  const jobDeps: CommsMetaJobDeps = {
    humanAuthorityAdmission: deps.humanAuthorityAdmission, uoaAssuranceResolver: deps.uoaAssuranceResolver,
    prisma,
    realtimeTransport,
    encryptionKeyRing,
    fileService,
    client: state.status === 'configured' ? createMetaGraphClient({ config: state.config }) : null,
  }
  // Clients › Newsletter: a campaign's batches through the team's own mailbox,
  // and a signup form's confirmation emails through the form's.
  registerNewsletterSendSubscription(deps)
  registerNewsletterSignupConfirmationSubscription(deps)
  // A person's marketing consent, on their own act: DeepCRM through a subject-attested
  // call for the team, which a deployment without DeepCRM's app key cannot sign.
  const deepCrmSubjectCall = (team: { externalOrgId: string; externalTeamId: string }) => deps.deepCrm.identity
    ? createDeepCrmSubjectToolCall({ connection: deps.deepCrm, team })
    : null
  registerNewsletterConsentWriteSubscription({ ...deps, deepCrmSubjectCall })
  // Clients › Contacts › Contact forms: each submission's record, list and note to the team, and its marketing email.
  registerContactFormSubscriptions({ ...deps, deepCrmSubjectCall })
  const whatsapp = resolveWhatsAppRuntime({ prisma, encryption: encryptionKeyRing,
    env: process.env, warn: message => console.warn(`[worker] ${message}`) })
  if (abortSignal.aborted) whatsapp?.provider.close()
  else abortSignal.addEventListener('abort', () => whatsapp?.provider.close(), { once: true })
  subscribe(WHATSAPP_RECEIPT_TOPIC, async job => {
    const payload = z.object({ receiptId: z.string().uuid() }).strict().parse(job.payload)
    if (!whatsapp) throw new Error('WhatsApp receipt processing is not configured')
    await processWhatsAppReceipt(whatsapp, payload.receiptId)
    await publishWhatsAppReceiptRealtime(prisma, realtimeTransport, payload.receiptId)
  }, { signal: abortSignal })
  subscribe(PERSONAL_SMS_REPLY_TOPIC, async (job) => {
    const payload = z.object({ receiptId: z.string().uuid() }).strict().parse(job.payload)
    if (!deps.config.model.baseUrl || !isLedgerEndpoint(deps.config.model.baseUrl)) {
      throw new Error('Personal SMS requires paid Ledger inference')
    }
    await executePersonalSmsReply({ prisma, modelClient: deps.modelClient,
      modelProvider: deps.config.model.provider }, payload.receiptId)
  }, { signal: abortSignal, concurrency: 1 })
  subscribe(SMS_RECEIPT_TOPIC, async (job) => {
    const payload = z.object({ receiptId: z.string().uuid(), recoverInbox: z.literal(true).optional() })
      .strict().parse(job.payload)
    const source = await prisma.smsReceipt.findUnique({ where: { id: payload.receiptId },
      select: { senderAdmissionStatus: true, senderAccessScope: true, personalOwnerSub: true, processedAt: true,
        allocation: { select: { endpointId: true } } } })
    const authority = source?.allocation && !payload.recoverInbox && !source.processedAt
      && source.senderAdmissionStatus === 'admitted' && source.senderAccessScope === 'team_member'
      && source.personalOwnerSub === null
      ? await prepareClientsReplyAuthority(prisma, source.allocation.endpointId, {
      humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver,
      }) : undefined
    await processSmsReceipt(prisma, { ...payload, onEligibleInbound: async (tx, arrival) => {
      await queueClientsReplyRun(tx, arrival, { authority })
    } })
    await publishSmsReceiptRealtime(prisma, realtimeTransport, payload.receiptId)
  }, { signal: abortSignal })
  subscribe(SMS_FINANCIAL_RECOVERY_TOPIC, async (job) => {
    const payload = z.object({ operationId: z.string().uuid() }).strict().parse(job.payload)
    await recoverSmsFinancialOperation(prisma, payload.operationId)
  }, { signal: abortSignal })
  subscribe(SMS_INBOUND_FINANCIAL_TOPIC, async (job) => {
    const payload = z.object({ receiptId: z.string().uuid() }).strict().parse(job.payload)
    await recoverSmsInboundFinancialReceipt(prisma, payload.receiptId)
  }, { signal: abortSignal })
  subscribe(SMS_PREPAID_RETIRE_TOPIC, async (job) => {
    const payload = z.object({ operationId: z.string().uuid() }).strict().parse(job.payload)
    await recoverSmsPrepaidRetirement(prisma, payload.operationId)
  }, { signal: abortSignal })

  subscribe(
    COMMS_META_WEBHOOK_TOPIC,
    async (job) => {
      await processCommsMetaWebhookJob(jobDeps, CommsMetaWebhookJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  subscribe(
    COMMS_META_HISTORY_TOPIC,
    async (job) => {
      await importCommsMetaHistoryJob(jobDeps, CommsMetaHistoryJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  subscribe(
    COMMS_META_VERIFY_SWEEP_TOPIC,
    async (job) => {
      if (!jobDeps.client) return
      const { bucket } = CommsMetaVerifySweepJobPayloadSchema.parse(job.payload)
      await sweepCommsMetaConnections(prisma, bucket)
    },
    { signal: abortSignal },
  )

  subscribe(
    COMMS_META_VERIFY_TOPIC,
    async (job) => {
      await verifyCommsMetaConnection(jobDeps, CommsMetaVerifyJobPayloadSchema.parse(job.payload))
    },
    { signal: abortSignal },
  )

  // A Clients message's files: fetched from the provider and kept, or freed
  // once the customer unsent the message (docs/standards/clients-meta-channels.md).
  const sms = resolveCommsSmsRuntime({ prisma, env: process.env, warn: () => undefined })
  subscribe(
    COMMS_ATTACHMENT_SYNC_TOPIC,
    async (job) => {
      await syncCommsMessageAttachments({
        prisma,
        fileService,
        source: {
          humanAuthorityAdmission: deps.humanAuthorityAdmission, uoaAssuranceResolver: deps.uoaAssuranceResolver,
          encryptionKeyRing,
          metaClient: jobDeps.client,
          sms: sms?.provider ?? null,
          threadTokenSecret: deps.config.auth.secret,
        },
      }, CommsAttachmentSyncJobPayloadSchema.parse(job.payload), job)
    },
    { signal: abortSignal },
  )

  // A person resumed automatic replies on a conversation still owed an answer:
  // wake its channel's agent, in a transaction of its own.
  subscribe(
    COMMS_AGENT_WAKE_TOPIC,
    async (job) => {
      await wakeClientsConversation(prisma, CommsAgentWakeJobPayloadSchema.parse(job.payload), {
        humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver,
      })
    },
    { signal: abortSignal },
  )

  // A customer service request's run starts: on its standing grant, or on a
  // manager's Approve (docs/standards/clients-services.md → "The service run").
  subscribe(
    CLIENTS_SERVICE_START_JOB,
    async (job) => {
      await startClientsServiceRequest(prisma, job.payload, {
        humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver,
      })
    },
    { signal: abortSignal },
  )

  // What a campaign's recipients did since its follow-up agent was last told
  // (docs/standards/newsletter.md → "Follow-up").
  subscribe(NEWSLETTER_FOLLOW_UP_TOPIC, async (job) => {
    await tellNewsletterFollowUp(prisma, { ...NewsletterFollowUpJobSchema.parse(job.payload), jobId: job.id })
  }, { signal: abortSignal })

  return { metaConfigured: jobDeps.client !== null }
}

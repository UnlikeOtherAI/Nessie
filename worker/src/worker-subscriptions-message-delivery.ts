import { finishStoppedReturn, RETURN_STOP_TOPIC } from './run/delegation/return-recovery.js'
import { startAutoContinuation } from './run/execute/continuation.js'
import {
  PushDispatchJobPayloadSchema, AnnouncementReminderJobPayloadSchema,
  RUN_AUTO_CONTINUATION_TOPIC, RunAutoContinuationJobPayloadSchema,
} from '@nessie/schemas'
import type { WebPushCredentials } from '@nessie/push'
import { refreshTicketProgress, TICKET_PROGRESS_REFRESH_TOPIC } from './control/ticket-progress-refresh.js'
import { handlePushDispatch } from './control/push-dispatch.js'
import { handleAnnouncementReminders } from './control/announcement-reminders.js'
import {
  SCHEDULED_MESSAGE_PUBLISH_TOPIC, ScheduledMessagePublishJobSchema, publishScheduledMessage,
} from './control/scheduled-message.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'

/** Message delivery uses persisted message IDs, so queue retries never create another post. */
export const registerMessageDeliverySubscriptions = (
  deps: WorkerCoreSubscriptionDeps, webPushCreds: WebPushCredentials | undefined,
): void => {
  const { prisma, realtimeTransport, encryptionKeyRing, abortSignal, subscribe } = deps
  // Both an exhausted handover and a stopped run can leave a recovery notice.
  subscribe(RUN_AUTO_CONTINUATION_TOPIC, async job => {
    await startAutoContinuation(prisma, RunAutoContinuationJobPayloadSchema.parse(job.payload),
      deps.humanAuthorityAdmission, realtimeTransport)
  }, { signal: abortSignal })
  subscribe(RETURN_STOP_TOPIC, async job => {
    await finishStoppedReturn(prisma, realtimeTransport, job.payload, { humanAuthority: deps.humanAuthorityAdmission })
  }, { signal: abortSignal })
// Every `push.dispatch` enqueue carries a deterministic idempotency key
// (`push:<messageId>` from the API, `push:reply:<runId>` from a run's
// interactive reply), so two enqueues collapse to one job; the handler then
// claims a `push_send_claims` row per endpoint before it calls a provider, so
// a job redelivered by a drain, a lock expiry or a nack skips every endpoint
// whose claim already reads `sent`, and genuinely retries the ones whose
// earlier attempt never reached the provider, because those claims were
// released. The guarantee that gives, and the cases it does not cover, are
// stated once in `control/push-send-claim.ts`; nothing here strengthens it.
// `push_deliveries` stays what it was — the post-send outcome log, not the
// guard.
subscribe(
  'push.dispatch',
  async (job) => {
    const payload = PushDispatchJobPayloadSchema.parse(job.payload)
    await handlePushDispatch(
      {
        prisma,
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(TICKET_PROGRESS_REFRESH_TOPIC, async job => {
  await refreshTicketProgress(prisma, realtimeTransport, job.payload)
}, { signal: abortSignal })
subscribe(SCHEDULED_MESSAGE_PUBLISH_TOPIC, async (job) => {
  const { messageId, boundWorkId } = ScheduledMessagePublishJobSchema.parse(job.payload)
  await publishScheduledMessage(prisma, realtimeTransport, messageId, boundWorkId)
}, { signal: abortSignal })
subscribe(
  'announcement.remind',
  async (job) => {
    const payload = AnnouncementReminderJobPayloadSchema.parse(job.payload)
    await handleAnnouncementReminders({ prisma, realtimeTransport,
      humanAuthorityAdmission: deps.humanAuthorityAdmission }, payload)
  },
  { signal: abortSignal },
)
}

import {
  AttentionDispatchJobPayloadSchema,
  BUDGET_ALERT_DISPATCH_TOPIC,
  BudgetAlertDispatchJobPayloadSchema,
  CallRingCancelJobPayloadSchema,
  CallRingDispatchJobPayloadSchema,
  PushDispatchJobPayloadSchema,
  AnnouncementReminderJobPayloadSchema,
  TriggerHealthAlertJobPayloadSchema,
  WorkflowRunFailureDispatchJobPayloadSchema,
} from '@nessie/schemas'
import { handlePushDispatch } from './control/push-dispatch.js'
import { handleAnnouncementReminders } from './control/announcement-reminders.js'
import { handleBudgetAlertDispatch } from './control/budget-alert-dispatch.js'
import { handleTriggerHealthAlert } from './control/trigger-health-dispatch.js'
import { handleWorkflowRunFailureDispatch } from './control/workflow-failure-dispatch.js'
import { handleAttentionDispatch } from './control/attention-dispatch.js'
import { resolveWebPushCredentials } from './control/web-push-credentials.js'
import { handleCallRingDispatch, handleCallRingCancel } from './control/call-ring-dispatch.js'
import { handleCallRingTimeout } from './control/call-lifecycle.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { handleNotificationIntentDispatch } from './control/notification-intent-dispatch.js'
import { z } from 'zod'

export const registerNotificationSubscriptions = (deps: WorkerCoreSubscriptionDeps): void => {
  const { abortSignal, config, encryptionKeyRing, prisma, realtimeTransport, subscribe } = deps
subscribe('notification.materialize', async (job) => {
  z.object({ intentId: z.string().uuid() }).strict().parse(job.payload)
  await handleNotificationIntentDispatch()
}, { signal: abortSignal })
subscribe(
  'call.ring-timeout',
  async (job) => {
    const payload = job.payload as { callId?: unknown }
    if (typeof payload.callId !== 'string') return
    await handleCallRingTimeout(prisma, realtimeTransport, payload.callId)
  },
  { signal: abortSignal },
)
// Fail fast at startup, not per-notification: a malformed VAPID configuration
// disables web push with one clear warning.
const webPush = resolveWebPushCredentials(config.webPush)
if (webPush.status === 'invalid') {
  console.warn('[worker] Web Push disabled — invalid VAPID configuration:', webPush.reason)
}
const webPushCreds = webPush.status === 'configured' ? webPush.credentials : undefined
subscribe(
  'call.ring-dispatch',
  async (job) => {
    const payload = CallRingDispatchJobPayloadSchema.parse(job.payload)
    await handleCallRingDispatch({
      authSecret: config.auth.secret ?? '',
      encryptionKeyRing,
      prisma,
      ...(webPushCreds ? { webPush: webPushCreds } : {}),
    }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  'call.ring-cancel',
  async (job) => {
    const payload = CallRingCancelJobPayloadSchema.parse(job.payload)
    await handleCallRingCancel({
      authSecret: config.auth.secret ?? '',
      encryptionKeyRing,
      prisma,
      ...(webPushCreds ? { webPush: webPushCreds } : {}),
    }, payload)
  },
  { signal: abortSignal },
)

subscribe(
  'attention.dispatch',
  async (job) => {
    const payload = AttentionDispatchJobPayloadSchema.parse(job.payload)
    await handleAttentionDispatch(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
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
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(
  'announcement.remind',
  async (job) => {
    const payload = AnnouncementReminderJobPayloadSchema.parse(job.payload)
    await handleAnnouncementReminders({ prisma, realtimeTransport }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  BUDGET_ALERT_DISPATCH_TOPIC,
  async (job) => {
    const payload = BudgetAlertDispatchJobPayloadSchema.parse(job.payload)
    await handleBudgetAlertDispatch(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(
  'trigger.health-alert',
  async (job) => {
    const payload = TriggerHealthAlertJobPayloadSchema.parse(job.payload)
    await handleTriggerHealthAlert(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)

subscribe(
  'workflow.run.failure-dispatch',
  async (job) => {
    const payload = WorkflowRunFailureDispatchJobPayloadSchema.parse(job.payload)
    await handleWorkflowRunFailureDispatch(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)

}

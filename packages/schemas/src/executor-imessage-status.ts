import { z } from 'zod'
import { ExecutorIMessageStateSchema } from '@nessie/executor-protocol/executor-imessage'

/**
 * iMessage on a Mac, as its owner sees it on the computer's Overview
 * (`GET /api/executors/:executorId/imessage`, docs/standards/imessage.md).
 * Only the computer's pairing owner can read it.
 *
 * `available` is whether the switch may be turned on here: a Mac that is the
 * owner's alone. `inForce` is whether it works now; a switch left on while the
 * computer is shared is suspended, not off. `state` is the Mac's last report,
 * only while in force. `reachable` says whether the Mac takes work right now —
 * off, asleep or paused, a send fails instead of waiting.
 */
export const ExecutorIMessageStatusSchema = z.object({
  available: z.boolean(),
  unavailableReason: z.enum(['not_mac', 'shared']).nullable(),
  enabled: z.boolean(),
  inForce: z.boolean(),
  enabledAt: z.string().datetime().nullable(),
  state: ExecutorIMessageStateSchema.nullable(),
  stateAt: z.string().datetime().nullable(),
  lastDeliveredAt: z.string().datetime().nullable(),
  reachable: z.boolean(),
}).strict()
export type ExecutorIMessageStatus = z.infer<typeof ExecutorIMessageStatusSchema>

/** `PUT /api/executors/:executorId/imessage`: the owner's switch. */
export const ExecutorIMessageSwitchRequestSchema = z.object({ enabled: z.boolean() }).strict()
export type ExecutorIMessageSwitchRequest = z.infer<typeof ExecutorIMessageSwitchRequestSchema>

/** What an `executor_imessage` bell row says: which permission or sign-in the Mac started to lack. */
export const ExecutorIMessageAlertSummarySchema = z.object({
  type: z.literal('health'),
  reason: z.enum(['needs_full_disk_access', 'needs_automation', 'messages_not_signed_in']),
})
export type ExecutorIMessageAlertSummary = z.infer<typeof ExecutorIMessageAlertSummarySchema>

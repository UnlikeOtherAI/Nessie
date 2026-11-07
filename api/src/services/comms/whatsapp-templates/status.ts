import type { OutreachApprovalState } from '@nessie/schemas'
import { z } from 'zod'

/**
 * A WhatsApp variant's standing with the provider (docs/standards/outreach.md
 * → "WhatsApp approval"). The provider's word arrives two ways — the status
 * webhook and the ten-minute poll — and both are read through these two
 * functions, so they can never disagree about what a word means or where a
 * variant may go next.
 */

/** Meta's words, from a webhook's `event` or a template read's `status`. Anything else changes nothing. */
const PROVIDER_STATES: Readonly<Record<string, OutreachApprovalState>> = {
  APPROVED: 'approved',
  REINSTATED: 'approved',
  REJECTED: 'rejected',
  PENDING: 'submitted',
  IN_APPEAL: 'submitted',
  PAUSED: 'paused',
  DISABLED: 'disabled',
  PENDING_DELETION: 'disabled',
  DELETED: 'disabled',
  ARCHIVED: 'disabled',
}

export const approvalStateForProvider = (status: string): OutreachApprovalState | null =>
  PROVIDER_STATES[status.trim().toUpperCase()] ?? null

/**
 * Where the provider's word may take a variant from each state. A draft was
 * never submitted and an SMS or email variant needs no approval, so nothing
 * moves them; disabled is the end. A rejected variant can still be approved
 * on appeal, and a paused one reinstated.
 */
const MOVES: Readonly<Record<OutreachApprovalState, readonly OutreachApprovalState[]>> = {
  approved: ['rejected', 'paused', 'disabled'],
  disabled: [],
  draft: [],
  not_required: [],
  paused: ['approved', 'disabled'],
  rejected: ['approved', 'submitted', 'disabled'],
  submitted: ['approved', 'rejected', 'paused', 'disabled'],
}

/** The state a variant moves to on the provider's word, or null when it stays where it is. */
export const nextApprovalState = (
  current: OutreachApprovalState,
  incoming: OutreachApprovalState,
): OutreachApprovalState | null => (MOVES[current].includes(incoming) ? incoming : null)

/** The states the provider decided, as opposed to the ones a submission puts a variant in. */
export const DECIDED_APPROVAL_STATES: readonly OutreachApprovalState[] = ['approved', 'rejected', 'paused', 'disabled']

/** Where a submitted variant lives with the provider: its business account and its template id. */
export const providerTemplateRef = (accountId: string, templateId: string): string => `${accountId}/${templateId}`

export const parseProviderTemplateRef = (ref: string): { accountId: string; templateId: string } | null => {
  const at = ref.lastIndexOf('/')
  return at > 0 && at < ref.length - 1 ? { accountId: ref.slice(0, at), templateId: ref.slice(at + 1) } : null
}

export type WhatsAppTemplateEvent = {
  /** The provider's id for the template, as the submission stored it. */
  templateId: string
  state: OutreachApprovalState
  reason: string | null
}

const TemplateStatusChangeSchema = z.object({
  field: z.literal('message_template_status_update'),
  value: z.object({
    event: z.string(),
    message_template_id: z.union([z.string(), z.number()]),
    reason: z.string().nullish(),
  }).passthrough(),
}).passthrough()

const EntrySchema = z.object({ changes: z.array(z.unknown()) }).passthrough()

const parseJson = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw
  try { return JSON.parse(raw) } catch { return null }
}

/** Meta says "NONE" when there is no reason; that is not a reason to show anybody. */
const reasonOf = (raw: string | null | undefined): string | null => {
  const reason = raw?.trim()
  return reason && reason.toUpperCase() !== 'NONE' ? reason.slice(0, 500) : null
}

/**
 * The template status changes in one provider event. AWS End User Messaging
 * Social publishes Meta's webhook entry as `whatsAppWebhookEntry`, a JSON
 * string inside the SNS message. Other fields — inbound messages, quality
 * ratings — are not template decisions and are left alone.
 */
export const whatsAppTemplateEvents = (snsMessage: string): WhatsAppTemplateEvent[] => {
  const outer = parseJson(snsMessage)
  if (!outer || typeof outer !== 'object') return []
  const entry = EntrySchema.safeParse(parseJson((outer as Record<string, unknown>).whatsAppWebhookEntry))
  if (!entry.success) return []
  return entry.data.changes.flatMap((change) => {
    const parsed = TemplateStatusChangeSchema.safeParse(change)
    if (!parsed.success) return []
    const state = approvalStateForProvider(parsed.data.value.event)
    return state ? [{ reason: reasonOf(parsed.data.value.reason), state,
      templateId: String(parsed.data.value.message_template_id) }] : []
  })
}

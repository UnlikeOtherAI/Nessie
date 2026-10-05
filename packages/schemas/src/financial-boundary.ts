import { z } from 'zod'

/**
 * The drafts-only boundary (docs/plans/2026-10-05-finance-agent/drafts-only-boundary.md).
 *
 * A drafts-only run prepares; it never approves, pays, buys, files or sends
 * money. The boundary is set in code on an agent, copied onto its runs and
 * inherited by everything a run starts, and it is checked before policy
 * rules, standing consent and approvals — so none of them can lift it.
 */
export const FinancialBoundarySchema = z.enum(['none', 'drafts_only'])
export type FinancialBoundary = z.infer<typeof FinancialBoundarySchema>

/** The stricter of two boundaries: a child run never has less than its parent. */
export const stricterFinancialBoundary = (
  ...boundaries: Array<FinancialBoundary | null | undefined>
): FinancialBoundary => (boundaries.includes('drafts_only') ? 'drafts_only' : 'none')

/** `PUT /api/agents/:agentId/financial-boundary`. There is no way back to `none`. */
export const SetAgentFinancialBoundaryBodySchema = z
  .object({ boundary: z.literal('drafts_only') })
  .strict()
export type SetAgentFinancialBoundaryBody = z.infer<typeof SetAgentFinancialBoundaryBodySchema>

/** Why a drafts-only run was refused. The admin words each one. */
export const BoundaryNoticeReasonSchema = z.enum([
  /** A request to a payment processor or a checkout path. */
  'payment_page',
  /** A site a drafts-only run may not use at all. */
  'blocked_site',
  /** A tool that can change money or records. */
  'write_tool',
  /** An outbound request that is not a read. */
  'write_request',
  /** A browser action the independent reviewer would not call a read. */
  'risky_action',
])
export type BoundaryNoticeReason = z.infer<typeof BoundaryNoticeReasonSchema>

/**
 * `Message.metadata.boundaryNotice`: the receipt for a refusal, written only by
 * the server, never from model text. `target` is a host or a tool's label,
 * never arguments.
 */
export const BoundaryNoticeSchema = z
  .object({
    schemaVersion: z.literal(1),
    boundary: z.literal('drafts_only'),
    reason: BoundaryNoticeReasonSchema,
    target: z.string().trim().min(1).max(120),
    /** The agent that was refused, as the notice should name it. */
    agentName: z.string().trim().min(1).max(120),
  })
  .strict()
export type BoundaryNotice = z.infer<typeof BoundaryNoticeSchema>

export const BoundaryNoticeMessageMetadataSchema = z
  .object({ boundaryNotice: BoundaryNoticeSchema })
  .passthrough()

/** Read a message's boundary notice, or null when it carries none. */
export const readBoundaryNotice = (metadata: unknown): BoundaryNotice | null => {
  const parsed = BoundaryNoticeSchema.safeParse(
    (metadata as { boundaryNotice?: unknown } | null | undefined)?.boundaryNotice,
  )
  return parsed.success ? parsed.data : null
}

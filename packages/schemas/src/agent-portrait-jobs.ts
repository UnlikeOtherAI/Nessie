import { z } from 'zod'

import { AgentAvatarPresetSchema, AgentAvatarStyleSchema } from './agent-avatar-style.js'
import { UoaSessionIdentitySchema } from '@nessie/executor-protocol/access-context'

/**
 * `agent_portraits.draw` — one portrait drawn or copied in the background
 * (docs/standards/agent-portraits.md). One job per portrait keeps each one
 * short, retryable and resumable after a drain.
 *
 * `billing` is who pays and signs: the organisation and team charged for a
 * drawing and the person it is drawn for, with their session's UOA identity
 * when the session has one (a deployment without a sign-in provider has none).
 * It is the team itself for a team's redraw, the publishing team for a
 * listing's stock, the platform operator's own team for the one-off redraw
 * of every agent, and the publishing superuser's team for a template's stock.
 */
export const AGENT_PORTRAIT_DRAW_TOPIC = 'agent_portraits.draw'

const billing = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  userId: z.string().uuid(),
  uoaIdentity: UoaSessionIdentitySchema.optional(),
}).strict()

export const AgentPortraitCardDrawJobPayloadSchema = z.object({
  billing,
  target: z.object({
    kind: z.literal('card'),
    cardId: z.string().uuid(),
    origin: z.record(z.unknown()),
  }).strict(),
}).strict()
export type AgentPortraitCardDrawJobPayload = z.infer<typeof AgentPortraitCardDrawJobPayloadSchema>

export const AgentPortraitDrawJobPayloadSchema = z.object({
  billing,
  target: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('agent'),
      agentId: z.string().uuid(),
      style: AgentAvatarStyleSchema,
      /** Replace a portrait whose origin predates tracking (the one-off redraw only). */
      replaceUntracked: z.boolean().default(false),
    }).strict(),
    z.object({
      kind: z.literal('listing'),
      listingId: z.string().uuid(),
      preset: AgentAvatarPresetSchema,
    }).strict(),
    z.object({
      kind: z.literal('template'),
      templateId: z.string().uuid(),
      /** The agent's id inside the template's package. */
      memberId: z.string().min(1).max(30),
      preset: AgentAvatarPresetSchema,
    }).strict(),
  ]),
}).strict()
export type AgentPortraitDrawJobPayload = z.infer<typeof AgentPortraitDrawJobPayloadSchema>

export const agentPortraitDrawJobKey = (input: { subject: string; requestId: string }): string =>
  ['agent-portrait-draw', input.subject, input.requestId].join(':')

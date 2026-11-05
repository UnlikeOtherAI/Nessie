import { z } from 'zod'

import { UoaSessionIdentitySchema } from '@nessie/executor-protocol/access-context'

// An agent home's three suggested questions (docs/done/2026-09-26-agent-home-suggestions.md).
// The home's read claims the hourly attempt and enqueues this job in the same
// transaction; the worker asks the model and saves the questions only while
// that attempt is still the latest one. Idempotency key:
// agent.home_suggestions:<organizationId>:<userId>:<agentId>:<claimedAt>.
export const AGENT_HOME_SUGGESTIONS_TOPIC = 'agent.home_suggestions'

export const AgentHomeSuggestionsJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  /** The selected team the home's history is read inside. */
  teamId: z.string().uuid(),
  projectId: z.string().uuid().nullable(),
  userId: z.string().uuid(),
  agentId: z.string().uuid(),
  channelId: z.string().uuid(),
  /** The attempt this job owns: its save is conditional on it still standing. */
  claimedAt: z.string().datetime(),
  /** What the attempt replaced, restored when the worker finds nothing to ask. */
  previousAttemptedAt: z.string().datetime().nullable(),
  /** The reader's session identity, which a signing Ledger needs for the call. */
  uoaIdentity: UoaSessionIdentitySchema.optional(),
})
export type AgentHomeSuggestionsJobPayload = z.infer<typeof AgentHomeSuggestionsJobPayloadSchema>

export const agentHomeSuggestionsJobKey = (payload: Pick<AgentHomeSuggestionsJobPayload,
  'organizationId' | 'userId' | 'agentId' | 'claimedAt'>): string =>
  `${AGENT_HOME_SUGGESTIONS_TOPIC}:${payload.organizationId}:${payload.userId}:${payload.agentId}:${payload.claimedAt}`

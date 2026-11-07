import { z } from 'zod'

import { AgentIdSchema } from '@nessie/executor-protocol/ids'

/** Server-authored pointer; names and links are resolved with the viewer's live access. */
export const SpecialistTeamRefSchema = z.object({
  schemaVersion: z.literal(1),
  rootAgentId: AgentIdSchema,
  revision: z.string().uuid(),
}).strict()

export type SpecialistTeamRef = z.infer<typeof SpecialistTeamRefSchema>

export const readSpecialistTeamRef = (metadata: unknown): SpecialistTeamRef | null => {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return null
  const candidate = (metadata as { specialistTeamRef?: unknown }).specialistTeamRef
  const result = SpecialistTeamRefSchema.safeParse(candidate)
  return result.success ? result.data : null
}

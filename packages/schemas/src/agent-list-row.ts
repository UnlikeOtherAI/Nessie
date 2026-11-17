import { z } from 'zod'
import { AgentAvailabilityProjectionSchema } from '@nessie/executor-protocol'
import { AgentRecordSchema } from './team-records.js'

/** Only facts drawn by the paged Agents table. */
export const AgentListRowSchema = AgentRecordSchema.pick({
  id: true, name: true, role: true, status: true, ownerUserId: true, owner: true,
  agentKind: true, systemManaged: true, systemSlug: true, visibility: true,
  provider: true, localInferenceBindingId: true, avatarAttachmentId: true, avatarBackgroundColor: true,
}).extend({ availability: AgentAvailabilityProjectionSchema.nullish() })
export type AgentListRow = z.infer<typeof AgentListRowSchema>

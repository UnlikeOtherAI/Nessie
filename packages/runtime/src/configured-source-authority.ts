import { getAuthControl, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { freshTeamAuthority } from './team-authority-context.js'

export const ConfiguredSourceKindSchema = z.enum([
  'agent_trigger', 'workflow_installation', 'outcome_job', 'task_set', 'agent_todo', 'agent_reminder',
  'ticket_work', 'gmail_action', 'dashboard_source', 'board_source', 'comms_connection', 'comms_endpoint',
  'comms_meta_page', 'product_integration_run', 'product_team_enablement', 'ticket_policy', 'mailbox_send_action',
])
export type ConfiguredSourceKind = z.infer<typeof ConfiguredSourceKindSchema>
const envelope = z.object({
  id: z.string().uuid(), kind: ConfiguredSourceKindSchema, fence: z.string().regex(/^[0-9a-f]{64}$/),
  authorizerUserId: z.string().uuid(),
}).strict()
export type ConfiguredSourceAuthority = Readonly<z.infer<typeof envelope>>

/** Call after the source's normal resource-authorized mutation; no supplied identity or owner tuple. */
export const captureConfiguredSourceAuthority = async (
  kind: ConfiguredSourceKind, sourceId: string, sourceGeneration: bigint,
): Promise<ConfiguredSourceAuthority> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.principalKind !== 'user') throw new TeamScopeError('A source requires its original human authorizer.')
  const result = envelope.safeParse(await getAuthControl().captureSourceAuthority(authority.control, {
    kind: ConfiguredSourceKindSchema.parse(kind), sourceId: z.string().uuid().parse(sourceId),
    sourceGeneration: sourceGeneration.toString(),
  }))
  if (!result.success || result.data.kind !== kind || result.data.authorizerUserId !== authority.scope.principalId) {
    throw new TeamScopeError('The configured source changed or its original authority was refused.')
  }
  return Object.freeze(result.data)
}

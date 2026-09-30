import { getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamRecordSchema } from '@nessie/schemas'
import { z } from 'zod'

const metadata = z.object({
  id: z.string().uuid(), organizationId: z.string().uuid(), createdAt: z.string().datetime(),
  callProvider: TeamRecordSchema.shape.callProvider,
}).strict()

/** Product extension fields of the original Team; its directory label comes from the live directory. */
export const readTeamProductMetadata = async (organizationId: string) => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== organizationId) throw new TeamScopeError()
  const result = metadata.parse(await getAuthControl().readCurrentTeamProductMetadata(original.control, {}))
  await freshTeamAuthority()
  if (result.organizationId !== organizationId || result.id !== original.scope.teamId) throw new TeamScopeError()
  return result
}

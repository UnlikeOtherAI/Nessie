import { getPrismaClient, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { freshTeamAuthority, withTeamAuthority, withoutTeamAuthority } from './team-authority-context.js'

const targetSchema = z.object({ alertId: z.string().uuid(), organizationId: z.string().uuid(),
  teamId: z.string().uuid(), userId: z.string().uuid() }).strict()
export type OriginalNotificationAttentionTarget = Readonly<z.infer<typeof targetSchema>>

/** Zero-input metadata from the original native attention job; never a recipient admission. */
export const readOriginalNotificationAttentionTarget = async (
): Promise<OriginalNotificationAttentionTarget | null> => {
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'job_claim' || original.scope.principalKind !== 'user') {
    throw new TeamScopeError('An actual original attention claim is required.')
  }
  const rows = await withoutTeamAuthority(() => withTeamAuthority(original, async () =>
    await getPrismaClient().$queryRaw<Array<{ value: unknown }>>`
      SELECT security.original_notification_attention_target() AS value
    `)).catch(() => { throw new TeamScopeError('The original attention target was refused.') })
  await freshTeamAuthority()
  if (rows.length !== 1) throw new TeamScopeError('The original attention target was refused.')
  if (rows[0]!.value === null) return null
  const target = Object.freeze(targetSchema.parse(rows[0]!.value))
  if (target.organizationId !== original.scope.organizationId || target.teamId !== original.scope.teamId) {
    throw new TeamScopeError('The original attention target changed Teams.')
  }
  return target
}

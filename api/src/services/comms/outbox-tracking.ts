import type { AuthorizedActionContext } from '@nessie/schemas'
import { OutboxError, resolveSelectedTeamManagement } from '@nessie/team-admin'
import type { RouteDeps } from '../../routes/types.js'

/** Both HTTP and MCP use the live selected-team manager check before changing tracking. */
export const outboxTrackingSettings = async (deps: Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver'>,
  actor: AuthorizedActionContext, enabled?: boolean) => {
  const access = await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver })
  if (enabled === undefined) {
    const team = await deps.prisma.team.findUniqueOrThrow({ where: { id: access.teamId },
      select: { outboxTrackingEnabled: true } })
    return { enabled: team.outboxTrackingEnabled, canManage: access.canManageTeam }
  }
  if (!access.canManageTeam) throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Team administrator access required')
  await deps.prisma.$transaction(async (tx) => {
    await tx.team.update({ where: { id: access.teamId }, data: { outboxTrackingEnabled: enabled } })
    if (!enabled) await tx.outboxItem.updateMany({ where: { teamId: access.teamId, pixelToken: { not: null } },
      data: { pixelToken: null, firstOpenedAt: null } })
  })
  return { enabled, canManage: true }
}

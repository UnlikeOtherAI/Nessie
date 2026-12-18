import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createDashboardMembership, resolveDashboardActor, setSourceCredential,
  DashboardServiceError, type CredentialStore } from '@nessie/dashboard'

export type DashboardSourcePlacement = {
  teamId: string; actor: NonNullable<Awaited<ReturnType<typeof resolveDashboardActor>>>;
  sourceVersion: Date; headerName: string | undefined; key: string; mode: 'bearer' | 'header';
  sourceId: string; value: string
}

/** Current presser prepares outside the card transaction; no card field supplies authority. */
export const prepareDashboardCardCredential = async (
  prisma: PrismaClient, input: { organizationId: string; teamId: string; userId: string;
    sourceActor?: AuthorizedActionContext; sourceId: string; key: string; value: string;
    mode: 'bearer' | 'header'; headerName?: string },
): Promise<DashboardSourcePlacement | null> => {
  const actor = await resolveDashboardActor(prisma, input)
  if (!actor || actor.guest) return null
  const source = await prisma.dashboardDataSource.findFirst({ where: { id: input.sourceId,
    organizationId: input.organizationId, teamId: input.teamId, archivedAt: null, kind: 'http' },
    select: { updatedAt: true } })
  return source ? { teamId: input.teamId, actor, sourceVersion: source.updatedAt,
    sourceId: input.sourceId, key: input.key, value: input.value, mode: input.mode,
    headerName: input.headerName } : null
}

export const storeDashboardCardCredential = async (
  tx: Prisma.TransactionClient, placement: DashboardSourcePlacement, credentials: CredentialStore,
) => {
  await tx.$queryRaw`SELECT id FROM dashboard_data_sources WHERE id = ${placement.sourceId}::uuid FOR UPDATE`
  const source = await tx.dashboardDataSource.findFirst({ where: { id: placement.sourceId,
    organizationId: placement.actor.organizationId, teamId: placement.teamId, archivedAt: null },
    select: { updatedAt: true } })
  if (!source || source.updatedAt.getTime() !== placement.sourceVersion.getTime()) {
    throw new DashboardServiceError(409, 'SOURCE_CHANGED', 'This source changed. Review it before entering the key again.')
  }
  return setSourceCredential({ prisma: tx, actor: placement.actor,
    membership: createDashboardMembership(tx, { authority: { teamId: placement.teamId,
      sourceActor: placement.actor.sourceActor } }) }, {
    sourceId: placement.sourceId, mode: placement.mode, headerName: placement.headerName,
    plaintext: placement.value,
  }, credentials)
}

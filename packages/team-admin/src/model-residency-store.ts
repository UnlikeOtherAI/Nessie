import { Prisma, type PrismaClient } from '@prisma/client'
import {
  MODEL_LEVEL_ACCESS_SETTING_KEY,
  MODEL_RESIDENCY_SETTING_KEY,
  parseModelLevelAccessMap,
  parseModelResidency,
  type ModelLevelAccessMap,
  type ModelResidency,
} from '@nessie/schemas'

/**
 * The stored rows behind Admin › AI models: the place (`inference.residency`)
 * and who may choose each level (`inference.levelAccess`), each an
 * organisation row and a team row of the `ScopedSetting` table.
 *
 * The organisation's residency row's `locked` flag is the "Require these
 * settings for every team" switch. It is written together with the lock on
 * the organisation's level-access row, and read from the residency row alone,
 * so the two can never disagree at read time. Team rows are never locked.
 *
 * Every write of either key goes through this module, inside one transaction
 * holding one advisory lock per organisation, so the switch and the values
 * it governs never interleave across replicas. The generic
 * `PUT /api/v1/workflows/settings/scoped/:key` refuses both keys.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export type ModelResidencyTarget = { organizationId: string; teamId: string | null }

export type InferenceScopeRows = {
  organisation: {
    /** The organisation's own place; null when it has chosen nothing. */
    residency: ModelResidency | null
    /** The "Require these settings for every team" switch. */
    required: boolean
    levelAccess: ModelLevelAccessMap
  }
  /** Null when no team was asked about. */
  team: { residency: ModelResidency | null; levelAccess: ModelLevelAccessMap } | null
}

const KEYS = [MODEL_RESIDENCY_SETTING_KEY, MODEL_LEVEL_ACCESS_SETTING_KEY]

type ScopedSettingReader = Pick<PrismaClient, 'scopedSetting'> | Pick<Prisma.TransactionClient, 'scopedSetting'>

/** The organisation's rows of both keys and, when asked, the team's. */
export const readInferenceScopeRows = async (
  prisma: ScopedSettingReader,
  target: ModelResidencyTarget,
): Promise<InferenceScopeRows> => {
  const rows = await prisma.scopedSetting.findMany({
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { key: true, locked: true, scope: true, value: true },
    where: {
      key: { in: KEYS },
      organizationId: target.organizationId,
      userId: null,
      OR: [
        { scope: 'organization', teamId: null },
        ...(target.teamId ? [{ scope: 'team' as const, teamId: target.teamId }] : []),
      ],
    },
  })
  const rowOf = (scope: 'organization' | 'team', key: string) =>
    rows.find((row) => row.scope === scope && row.key === key)
  const organisationResidency = rowOf('organization', MODEL_RESIDENCY_SETTING_KEY)
  return {
    organisation: {
      levelAccess: parseModelLevelAccessMap(rowOf('organization', MODEL_LEVEL_ACCESS_SETTING_KEY)?.value ?? null),
      required: organisationResidency?.locked ?? false,
      residency: parseModelResidency(organisationResidency?.value ?? null),
    },
    team: target.teamId
      ? {
        levelAccess: parseModelLevelAccessMap(rowOf('team', MODEL_LEVEL_ACCESS_SETTING_KEY)?.value ?? null),
        residency: parseModelResidency(rowOf('team', MODEL_RESIDENCY_SETTING_KEY)?.value ?? null),
      }
      : null,
  }
}

/** Every team row of both keys in an organisation, for the switch's confirm counts. */
export const readTeamInferenceRows = async (
  prisma: ScopedSettingReader,
  organizationId: string,
): Promise<Map<string, { residency: ModelResidency | null; levelAccess: ModelLevelAccessMap }>> => {
  const rows = await prisma.scopedSetting.findMany({
    select: { key: true, teamId: true, value: true },
    where: { key: { in: KEYS }, organizationId, scope: 'team', teamId: { not: null }, userId: null },
  })
  const teams = new Map<string, { residency: ModelResidency | null; levelAccess: ModelLevelAccessMap }>()
  for (const row of rows) {
    const team = teams.get(row.teamId!) ?? { levelAccess: {}, residency: null }
    if (row.key === MODEL_RESIDENCY_SETTING_KEY) team.residency = parseModelResidency(row.value)
    else team.levelAccess = parseModelLevelAccessMap(row.value)
    teams.set(row.teamId!, team)
  }
  return teams
}

/**
 * Run `work` in one transaction holding the organisation's model-residency
 * lock, taken before any read so a second writer waits and then reads the
 * first one's rows.
 */
export const withModelResidencyLock = <T>(
  prisma: PrismaClient,
  organizationId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`model-residency:${organizationId}`}::text, 0))
  `
  return work(tx)
})

export type InferenceScopeRowWrite = {
  organizationId: string
  key: typeof MODEL_RESIDENCY_SETTING_KEY | typeof MODEL_LEVEL_ACCESS_SETTING_KEY
  scope: 'organization' | 'team'
  teamId: string | null
  /** null leaves the row expressing only its lock. */
  value: Prisma.InputJsonValue | null
  locked: boolean
  updatedByUserId: string
}

/** One row, created or updated in place. Call inside `withModelResidencyLock`. */
export const upsertInferenceScopeRow = async (
  tx: Prisma.TransactionClient,
  input: InferenceScopeRowWrite,
): Promise<void> => {
  const teamId = input.scope === 'team' ? input.teamId : null
  const existing = await tx.scopedSetting.findFirst({
    select: { id: true },
    where: { key: input.key, organizationId: input.organizationId, scope: input.scope, teamId, userId: null },
  })
  const data = {
    locked: input.scope === 'organization' ? input.locked : false,
    updatedByUserId: input.updatedByUserId,
    value: input.value === null ? Prisma.DbNull : input.value,
  }
  if (existing) {
    await tx.scopedSetting.update({ data, where: { id: existing.id } })
    return
  }
  await tx.scopedSetting.create({
    data: { ...data, key: input.key, organizationId: input.organizationId, scope: input.scope, teamId, userId: null },
  })
}

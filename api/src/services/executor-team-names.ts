import type { Executor, PrismaClient } from '@prisma/client'
import { ExecutorError, EXECUTOR_ERROR_CODES } from '@nessie/executor-manage'
import { lookupUoaPublicTeams, type UoaPublicTeamLookupDeps } from './uoa-public-team-lookup.js'

/** The protocol's display-name bound (`ExecutorDaemonTeamNamesSchema`). */
const NAME_MAXIMUM = 160
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ExecutorNameSubject = Pick<Executor, 'id' | 'organizationId' | 'pairingTeamId'>

export type ExecutorTeamNames = {
  organization: { id: string; name: string }
  team: { id: string; name: string } | null
}

const shown = (name: string | null | undefined): string | null => {
  const trimmed = name?.trim()
  return trimmed ? trimmed.slice(0, NAME_MAXIMUM) : null
}

/**
 * The organisation and team names of paired computers, resolved now and
 * never stored (the Nessie Computer contract §13). No person is involved:
 *
 * - a UOA-bound organisation's names come from UOA's public team lookup by the
 *   computer's `pairingTeamId` — one call for the whole batch, no product key,
 *   no subject assertion — and only when UOA places that team in the
 *   organisation the computer belongs to;
 * - an install with no UOA answers its own organisation and team names.
 *
 * A computer that cannot be named — a team UOA no longer knows, a UOA-bound
 * pairing with no team, a missing name — is absent from the map. A UOA outage
 * throws `UoaPublicTeamLookupUnavailableError`: nobody could look, which is
 * not the same as "no such team".
 */
export const resolveExecutorTeamNames = async (
  prisma: PrismaClient,
  executors: readonly ExecutorNameSubject[],
  deps: UoaPublicTeamLookupDeps = {},
): Promise<Map<string, ExecutorTeamNames>> => {
  if (executors.length === 0) return new Map()
  const organizations = new Map((await prisma.organization.findMany({
    where: { id: { in: [...new Set(executors.map((executor) => executor.organizationId))] } },
    select: { id: true, name: true, externalOrgId: true },
  })).map((organization) => [organization.id, organization]))
  const bound = executors.filter((executor) => organizations.get(executor.organizationId)?.externalOrgId
    && executor.pairingTeamId)
  const localTeamIds = executors.flatMap((executor) => {
    const organization = organizations.get(executor.organizationId)
    return organization && !organization.externalOrgId && executor.pairingTeamId && UUID.test(executor.pairingTeamId)
      ? [executor.pairingTeamId] : []
  })
  const [uoaTeams, localTeams] = await Promise.all([
    lookupUoaPublicTeams(bound.map((executor) => executor.pairingTeamId!), deps),
    localTeamIds.length === 0 ? [] : prisma.team.findMany({
      where: { id: { in: [...new Set(localTeamIds)] }, systemManaged: false },
      select: { id: true, name: true, project: { select: { organizationId: true } } },
    }),
  ])
  const names = new Map<string, ExecutorTeamNames>()
  for (const executor of executors) {
    const organization = organizations.get(executor.organizationId)
    if (!organization) continue
    if (organization.externalOrgId) {
      const team = executor.pairingTeamId ? uoaTeams.get(executor.pairingTeamId) : undefined
      const organizationName = shown(team?.orgName)
      const teamName = shown(team?.teamName)
      if (!team || team.orgId !== organization.externalOrgId || !organizationName || !teamName) continue
      names.set(executor.id, {
        organization: { id: organization.id, name: organizationName },
        team: { id: team.teamId, name: teamName },
      })
      continue
    }
    const organizationName = shown(organization.name)
    if (!organizationName) continue
    if (!executor.pairingTeamId) {
      names.set(executor.id, { organization: { id: organization.id, name: organizationName }, team: null })
      continue
    }
    const team = localTeams.find((entry) => entry.id === executor.pairingTeamId
      && entry.project.organizationId === organization.id)
    const teamName = shown(team?.name)
    if (!team || !teamName) continue
    names.set(executor.id, {
      organization: { id: organization.id, name: organizationName }, team: { id: team.id, name: teamName },
    })
  }
  return names
}

/**
 * The names a pairing claim carries (`pairing/poll`, `confirm`, `connection`),
 * person-free like every other name read. Old computers require both names on
 * a claim, so a computer that cannot be named is refused rather than answered
 * without them; a UOA outage propagates for the route to answer as temporary.
 */
export const executorPairingNames = async (
  prisma: PrismaClient, executor: Executor, deps: UoaPublicTeamLookupDeps = {},
): Promise<ExecutorTeamNames> => {
  const names = (await resolveExecutorTeamNames(prisma, [executor], deps)).get(executor.id)
  if (!names || (executor.pairingTeamId && !names.team)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
      'This computer\'s organisation or team is unavailable.')
  }
  return names
}

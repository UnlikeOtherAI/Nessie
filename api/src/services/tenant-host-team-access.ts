import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { UoaRosterUnavailableError } from './uoa-org-roster.js'

import {
  readCurrentUoaTeamDirectory,
  type UoaDirectoryRefreshDeps,
} from './uoa-directory-refresh.js'

type ActorDirectoryInput = {
  identity: UoaSessionIdentity | undefined
  /** The local organisation of the session's active team. */
  organizationId: string
  userId: string
}

/**
 * The UOA teams this person holds, from the live canonical directory.
 *
 * No identity answers empty. A cold directory that could not be read is an
 * unavailable answer, never local membership or a verified empty directory.
 */
export const readActorUoaTeams = async (
  _prisma: PrismaClient,
  input: ActorDirectoryInput,
  deps: UoaDirectoryRefreshDeps = {},
): Promise<Array<{ organizationId: string; teamId: string }>> => {
  // A tenant hostname is only meaningful for a UOA session: the ids exist to
  // run a UOA team switch, which refuses every other kind of session outright.
  if (!input.identity) return []

  try {
    return (await readCurrentUoaTeamDirectory(input.identity, deps)).entries
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError) return []
    if (error instanceof UoaOrgRequestUnavailableError) throw new UoaRosterUnavailableError(error.message)
    throw error
  }
}

/** The exact live directory gates disclosure; resolving a host grants no admission. */
export const actorHoldsUoaTeam = async (
  prisma: PrismaClient,
  input: ActorDirectoryInput & {
    team: { externalOrgId: string; externalTeamId: string }
  },
  deps: UoaDirectoryRefreshDeps = {},
): Promise<boolean> => {
  const teams = await readActorUoaTeams(prisma, input, deps)
  return teams.some((entry) =>
    entry.organizationId === input.team.externalOrgId
    && entry.teamId === input.team.externalTeamId)
}

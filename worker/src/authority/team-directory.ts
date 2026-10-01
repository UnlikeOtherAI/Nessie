import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import { readCurrentTeamDirectory, readCurrentTeamDescriptor, type UoaOrgRequestDeps } from '@nessie/runtime'
import { runWorkerExternalOperation } from './claim-context.js'

/** Directory material comes from the live exact-team authority, never product User rows. */
export const readWorkerTeamDirectory = (deps: UoaOrgRequestDeps = {}) =>
  runWorkerExternalOperation(() => readCurrentTeamDirectory(deps))

export const readWorkerTeamDescriptor = (deps: UoaOrgRequestDeps = {}) =>
  runWorkerExternalOperation(() => readCurrentTeamDescriptor(deps))

export const findWorkerTeamMember = async (userId: string) =>
  (await readWorkerTeamDirectory()).find((member) => member.userId === userId) ?? null

export const isActiveWorkerTeamMember = async (organizationId: string, userId: string): Promise<boolean> => {
  if (requireAdmittedTeamScope().organizationId !== organizationId) {
    throw new TeamScopeError('The directory request is outside the original claim.')
  }
  return (await findWorkerTeamMember(userId)) !== null
}

export const readWorkerPersonNames = async (
  ids: readonly string[], deps: UoaOrgRequestDeps = {},
): Promise<Map<string, string>> => {
  if (ids.length === 0) return new Map()
  const wanted = new Set(ids)
  return new Map((await readWorkerTeamDirectory(deps))
    .filter(({ userId }) => wanted.has(userId)).map(({ userId, displayName }) => [userId, displayName]))
}

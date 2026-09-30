import type { PrismaClient } from '@prisma/client'
import { currentAdmittedTeamScope, TeamScopeError } from '@nessie/db'

import { ensureSharedChannelRootInTransaction } from './channel-create.js'

/** App surfaces live in the admitted real Team; there is no hidden system Team. */
export const ensureSystemTeam = async (
  prisma: PrismaClient,
  input: { lockKey: string; name: string; organizationId: string },
): Promise<string> => {
  const scope = currentAdmittedTeamScope()
  if (!scope || scope.organizationId !== input.organizationId) throw new TeamScopeError('The admitted real Team is required.')
  await prisma.$transaction((tx) => ensureSharedChannelRootInTransaction(tx, input.organizationId))
  return scope.teamId
}

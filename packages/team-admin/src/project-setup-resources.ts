import type { PrismaClient } from '@prisma/client'
import { executorInSelectedTeamWhere, readDevAgentCapacity } from '@nessie/executor-manage'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { BoardSourceAuthorityError, prepareBoardSourceAuthority } from './board-source-authority.js'

/** Only disclose the presence of assignments and a usable test route. A
 * machine name, pairing identity, load and account data stay in Computers. */
export async function projectSetupComputers(db: PrismaClient, actor: AuthorizedActionContext,
  agentId: string, encryption?: EncryptionKeyRingInput) {
  const assigned = await db.executor.findMany({ where: {
    organizationId: actor.tenant.organizationId, scopeKind: 'private', removedAt: null,
    status: { notIn: ['pending_pairing', 'revoked'] }, AND: [await executorInSelectedTeamWhere(db, actor.tenant)],
    privateAssignments: { some: { principalKind: 'agent', agentId, invalidatedAt: null } },
  }, select: { id: true } })
  const capacity = encryption && assigned.length
    ? await readDevAgentCapacity(db, encryption, actor, agentId, new Date(), [],
        { platform: null, pinnedMachineId: null }) : []
  const buildMachines = capacity.filter(machine => machine.now.builds.available
    && assigned.some(item => item.id === machine.id))
  return { assigned: assigned.length > 0, testRoute: buildMachines.length > 0,
    assignedIds: assigned.map(item => item.id) }
}

const repository = z.object({ kind: z.literal('repository'), owner: z.string().min(1), repo: z.string().min(1) })

/** An active source identifies a repository, never a permission to push. */
export async function projectSetupRepositories(db: PrismaClient, scope: {
  organizationId: string; teamId: string; projectId: string; humanAuthority?: HumanAuthorityAdmission
}) {
  const { organizationId, projectId, teamId } = scope
  const sources = await db.boardSource.findMany({ where: { organizationId, projectId, provider: 'github',
    healthState: 'active', connection: { organizationId, selectedTeamId: teamId, status: 'active' } },
    select: { id: true, container: true, connectionId: true } })
  const repositories = []
  for (const source of sources) {
    const parsed = repository.safeParse(source.container)
    if (!parsed.success) continue
    try {
      const authority = await prepareBoardSourceAuthority(db, source.connectionId, scope)
      await db.$transaction(tx => authority.consume(tx))
      repositories.push({ sourceId: source.id, owner: parsed.data.owner, repository: parsed.data.repo })
    } catch (error) {
      if (!(error instanceof BoardSourceAuthorityError)) throw error
    }
  }
  return repositories
}

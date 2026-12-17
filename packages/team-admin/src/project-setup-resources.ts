import type { PrismaClient } from '@prisma/client'
import { devAgentComputers, executorInSelectedTeamWhere, hasAssignedDevBuildRoute,
  verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { BoardSourceAuthorityError, prepareBoardSourceAuthority } from './board-source-authority.js'

/** Only disclose the presence of assignments and a usable test route. A
 * machine name, pairing identity, load and account data stay in Computers. */
export async function projectSetupComputers(db: PrismaClient, actor: AuthorizedActionContext,
  agentId: string, encryption?: EncryptionKeyRingInput,
  environment?: { machineId: string; instanceId: string }, computerId?: string) {
  const { organizationId, teamId } = actor.tenant
  const pairedMachine = environment && teamId
    ? await verifiedDevEnvironmentMachine(db, { organizationId, teamId }, environment.instanceId, environment.machineId)
    : null
  const personal = await db.executor.findMany({ where: {
    organizationId: actor.tenant.organizationId, scopeKind: 'private', removedAt: null,
    status: { notIn: ['pending_pairing', 'revoked'] }, AND: [await executorInSelectedTeamWhere(db, actor.tenant)],
    privateAssignments: { some: { principalKind: 'agent', agentId, invalidatedAt: null } },
  } })
  // Ticket bindings include explicitly assigned private Computers. An
  // organisation Computer needs the native operation grant or a granted T3
  // environment. Use the same selected-team and capacity gates as Dev.
  const shared = await devAgentComputers(db, actor, agentId, pairedMachine ? [pairedMachine] : [], 'team')
  const assigned = [...personal, ...shared].filter(machine => !computerId || machine.id === computerId)
  const testRoute = !!encryption && hasAssignedDevBuildRoute(assigned.filter(machine =>
    !environment || machine.id === pairedMachine), encryption)
  const paired = !!pairedMachine && assigned.some(machine => machine.id === pairedMachine)
  return { assigned: assigned.length > 0, testRoute, paired }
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

/** A lists grant alone cannot run a ticket workflow. Organisation switches
 * take precedence over the agent's explicit tool grants. */
export const projectSetupTools = async (db: PrismaClient, organizationId: string, toolPolicy: unknown) => {
  const policy = toolPolicy && typeof toolPolicy === 'object' ? toolPolicy as Record<string, unknown> : {}
  const required = ['ticket_read', 'ticket_comment_add', 'ticket_move']
  const disabled = await db.toolRegistryEntry.findMany({ where: {
    organizationId, builtin: true, scopeKey: 'builtin', enabled: false,
    toolId: { in: [...required, 'project_operator'] },
  }, select: { toolId: true } })
  const granted = (id: string) => policy[id] === true && !disabled.some(entry => entry.toolId === id)
  return { missingTools: required.filter(id => !granted(id)), operatorGranted: granted('project_operator') }
}

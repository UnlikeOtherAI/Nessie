import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeRequirement } from './finance-native-access.js'
import { lockPairedFinanceCredential } from './finance-paired-access.js'

type FenceScope = {
  organizationId: string
  teamId: string
  sponsorUserId: string
  requirement: FinanceNativeRequirement
}
type ProjectReference = { projectId: string | null }

/** Internal locking only. This grants nothing; consume the same opaque original after every lock wait.
 * The candidate installs the matching exclusive policy-writer triggers. Its absent function fails closed.
 * Native callers hold their ledger lock first. All locks live until the owning transaction settles.
 */
export const lockFinanceNativeCommitAuthority = async (tx: Prisma.TransactionClient,
  original: AuthorizedActionContext, scope: FenceScope, runId?: string): Promise<void> => {
  await tx.$executeRaw`SELECT finance_native_lock_policy(
    ${scope.organizationId}::uuid, ${scope.requirement.resourceType}::text, ${scope.requirement.action}::text)`
  // Pin the local references and rollout bit, not a second identity/membership authority.
  await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${scope.organizationId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${scope.sponsorUserId}::uuid FOR SHARE`
  const teams = await tx.$queryRaw<ProjectReference[]>`SELECT project_id AS "projectId" FROM teams
    WHERE id = ${scope.teamId}::uuid FOR SHARE`
  for (const team of teams) if (team.projectId)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${team.projectId}::uuid FOR SHARE`
  if (!original.actionContext.uoaIdentity) {
    // Only unbound installs use these rows. Missing membership still refuses in canonical consumption.
    await tx.$queryRaw`SELECT id FROM organization_members
      WHERE organization_id = ${scope.organizationId}::uuid AND user_id = ${scope.sponsorUserId}::uuid FOR SHARE`
    await tx.$queryRaw`SELECT id FROM team_members
      WHERE team_id = ${scope.teamId}::uuid AND user_id = ${scope.sponsorUserId}::uuid FOR SHARE`
  }
  await lockPairedFinanceCredential(tx, original)
  const agentId = original.actionContext.agentId
    ?? (original.actor.actorType === 'agent' ? original.actor.actorId : undefined)
  if (!agentId) return
  // IDs come from the prepared closure, never from a later caller-mutated runtime/actor object.
  const channels = await tx.$queryRaw<ProjectReference[]>`SELECT project_id AS "projectId" FROM channels
    WHERE id = ${original.actionContext.channelId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM threads WHERE id = ${original.actionContext.threadId}::uuid FOR SHARE`
  const agents = await tx.$queryRaw<ProjectReference[]>`SELECT project_id AS "projectId" FROM agents
    WHERE id = ${agentId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM runs WHERE id = ${runId}::uuid FOR SHARE`
  // Scope follows the referenced projects. Pin those rows before the fresh canonical predicate reads them.
  const projects = [...new Set([...channels, ...agents].map(row => row.projectId).filter(id => id !== null))].sort()
  for (const projectId of projects)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR SHARE`
  // consumeActorHumanAuthority already locks the exact UOA custody row FOR SHARE and enforces its deadline.
}

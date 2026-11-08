import type { AuthorizedActionContext } from '@nessie/schemas'
import { grantSelection, importSelectionContains, requireActiveImportGrant,
  requireImportComputer, type ImportClient } from './import-authority.js'

/** Discover candidates from the authenticated current actor and exact original
 * routing IDs. A supplied grant ID never creates authority. Ambiguous grants are
 * returned as distinct decisions, ordered deterministically, never collapsed.
 * Original project IDs are filters; they are not Nessie workspace identities.
 */
export async function resolveRetainedT3ReadGrants(db: ImportClient, actor: AuthorizedActionContext,
  input: { executorId: string; environmentId: string; threadId?: string; projectId?: string }) {
  const { human } = await requireImportComputer(db, actor, input.executorId)
  const candidates = await db.executorT3ImportGrant.findMany({ where: {
    executorId: input.executorId, environmentId: input.environmentId, userId: human.userId,
    organizationId: human.organizationId, teamId: human.teamId, subject: human.identity.subject,
    externalOrgId: human.identity.organizationId, externalTeamId: human.identity.teamId,
    consumedAt: { not: null }, revokedAt: null, expiresAt: { gt: new Date() },
  }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] })
  const admitted = []
  for (const candidate of candidates) {
    const { grant } = await requireActiveImportGrant(db, actor, candidate.id)
    const selection = grantSelection(grant)
    if (input.threadId && !importSelectionContains(selection, input.threadId)) continue
    if (input.projectId && selection.kind === 'threads' && !selection.projectIds.includes(input.projectId)) continue
    if (input.threadId || input.projectId) {
      const source = await db.executorT3SessionSource.findFirst({ where: {
        executorId: input.executorId, environmentId: input.environmentId,
        physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
        ...(input.threadId ? { threadId: input.threadId } : {}),
        ...(input.projectId ? { projectRef: input.projectId } : {}),
        ...(selection.kind === 'threads' && !input.threadId ? { threadId: { in: selection.threadIds } } : {}),
        sourceState: { in: ['active', 'archived'] },
        session: { is: { importGrantId: { not: null } } },
      }, select: { threadId: true } })
      if (!source) continue
    }
    admitted.push({ grantId: grant.id, executorId: grant.executorId, environmentId: grant.environmentId,
      physicalRootKey: grant.physicalRootKey, admittedRootKey: grant.admittedRootKey,
      captureGeneration: grant.captureGeneration, generation: grant.generation,
      selection, expiresAt: grant.expiresAt, basis: 'prospective-import-grant' as const })
  }
  return admitted
}

import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { requireImportHuman, requireActiveImportGrant, grantSelection, type ImportClient } from './import-authority.js'

/** Product-grant recipient selector for imported T3 rows. Call this only through
 * the retained-session facade; native snapshots/input/bridge routes intentionally
 * exclude these rows. An import grant does not authorize any linked native ID.
 * Explicit shares need their own admitted per-thread read scope; they are never
 * inferred from computer use, ancestry or possession of this person's grant ID.
 */
export async function retainedImportSessionAccessWhere(db: ImportClient, actor: AuthorizedActionContext,
  grantId: string): Promise<Prisma.ExecutorHostSessionWhereInput> {
  await requireImportHuman(db, actor)
  const { grant } = await requireActiveImportGrant(db, actor, grantId)
  const selection = grantSelection(grant)
  return { executorId: grant.executorId, importGrantId: { not: null },
    // The first-import marker is not historical ownership. A second recipient
    // needs their own explicit native-approved source grant; it can authorize
    // this same app identity without replacing its first-import provenance.
    executor: { is: { retainedImportGrants: { some: { id: grant.id, generation: grant.generation,
      userId: grant.userId, teamId: grant.teamId, subject: grant.subject, consumedAt: { not: null },
      revokedAt: null, expiresAt: { gt: new Date() }, issuer: { is: { approvedAt: { not: null },
        revokedAt: null, expiresAt: { gt: new Date() } } } } } } },
    t3Source: { is: { executorId: grant.executorId, environmentId: grant.environmentId,
      physicalRootKey: grant.physicalRootKey, captureGeneration: grant.captureGeneration,
      sourceState: { in: ['active', 'archived'] },
      ...(selection.kind === 'threads' ? { threadId: { in: selection.threadIds } } : {}),
      sourceRoot: { is: { availability: 'available', captureGeneration: grant.captureGeneration,
        aliases: { some: { executorId: grant.executorId, admittedRootKey: grant.admittedRootKey } },
        environment: { is: { sourceConflict: false } } } } } } }
}

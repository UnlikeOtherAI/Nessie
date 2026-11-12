import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { LocalInferenceBindingError } from './local-inference-bindings.js'
import { localInferenceHostTeamScope } from './local-inference-team-scope.js'

/** The selected Computer is the doorway; physical controls may fan out only after admission. */
export const mutateOwnedLocalInferenceHost = async <T>(
  prisma: PrismaClient, actor: AuthorizedActionContext, hostId: string,
  humanAuthority: HumanAuthorityAdmission | undefined, mutate: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const missing = () => new LocalInferenceBindingError('NOT_FOUND', 'Local host not found.')
  if (actor.actor.actorType !== 'user' || !teamId) throw missing()
  const where = { id: hostId, organizationId, custodianUserId: actor.actor.actorId, revokedAt: null }
  const exists = async (db: PrismaClient | Prisma.TransactionClient) => db.localInferenceHost.findFirst({
    where: { ...where, AND: [await localInferenceHostTeamScope(db, organizationId, teamId)] },
    select: { id: true, inferenceResourceId: true },
  })
  if (!await exists(prisma)) throw missing()
  const prepared = await prepareSavedActorAuthority(prisma, { organizationId, teamId,
    userId: actor.actor.actorId, origin: actor }, humanAuthority, actor, { fresh: true })
  const assertAllowed = (status: string) => {
    if (status === 'allowed') return
    throw new LocalInferenceBindingError(status === 'unavailable' || status === 'expired'
      ? 'ENTITLEMENT_UNAVAILABLE' : 'NOT_FOUND', 'The original computer owner authority could not be verified.')
  }
  assertAllowed(prepared.decision.status)
  return prisma.$transaction(async tx => {
    assertAllowed((await prepared.consume(tx, actor)).status)
    // Physical controls lock the resource before touching any of its sibling
    // hosts. Keeping that order also avoids two owners' simultaneous fanouts.
    const selected = await exists(tx)
    if (!selected) throw missing()
    if (selected.inferenceResourceId) await tx.$queryRaw`
      SELECT id FROM local_inference_resources WHERE id = ${selected.inferenceResourceId}::uuid FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM local_inference_hosts WHERE id = ${hostId}::uuid FOR UPDATE`
    const current = await exists(tx)
    if (!current || current.inferenceResourceId !== selected.inferenceResourceId) throw missing()
    return mutate(tx)
  })
}

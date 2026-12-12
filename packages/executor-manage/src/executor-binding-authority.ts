import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { matchesCapturedHumanAuthority, prepareActorHumanAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'

export type CapturedExecutorBinding = { humanAuthority: unknown }
export type ExecutorBindingAuthority =
  | { status: 'allowed'; actorContext: AuthorizedActionContext }
  | { status: 'denied' | 'unavailable' }

/** The original binding principal authorizes only the computer; never the general tool actor. */
export const prepareCapturedExecutorBindingAuthority = async (
  bindings: readonly CapturedExecutorBinding[],
  scope: { organizationId: string; teamId: string }, admission: HumanAuthorityAdmission | undefined,
): Promise<ExecutorBindingAuthority> => {
  const first = AuthorizedActionContextSchema.safeParse(bindings[0]?.humanAuthority)
  if (!bindings.length || !first.success) return { status: 'denied' }
  const source = first.data
  const userId = source.actor.actorType === 'user' ? source.actor.actorId : source.actionContext.effectiveUserId
  if (!userId || source.tenant.organizationId !== scope.organizationId || source.tenant.teamId !== scope.teamId
    || bindings.some(binding => !matchesCapturedHumanAuthority(binding.humanAuthority, source))) return { status: 'denied' }
  if (!admission) return { status: 'unavailable' }
  const prepared = await prepareActorHumanAuthority(admission, source)
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) {
    return { status: prepared.decision.status === 'unavailable' ? 'unavailable' : 'denied' }
  }
  return { status: 'allowed', actorContext: prepared.actorContext }
}

/** Call outside effect locks. Command creation/fences consume this receipt again under their transaction. */
export const prepareRunExecutorBindingAuthority = async (
  prisma: PrismaClient, input: { runId: string; actorContext: AuthorizedActionContext },
  admission?: HumanAuthorityAdmission,
): Promise<ExecutorBindingAuthority> => {
  const organization = await prisma.organization.findUnique({ where: { id: input.actorContext.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return { status: 'denied' }
  if (!organization.externalOrgId) return { status: 'allowed', actorContext: input.actorContext }
  const bindings = await prisma.executorBinding.findMany({ where: { runId: input.runId },
    select: { humanAuthority: true } })
  if (!bindings.length) return { status: 'allowed', actorContext: input.actorContext }
  const teamId = input.actorContext.tenant.teamId ?? input.actorContext.actionContext.teamId
  if (!teamId) return { status: 'denied' }
  return prepareCapturedExecutorBindingAuthority(bindings,
    { organizationId: input.actorContext.tenant.organizationId, teamId }, admission)
}

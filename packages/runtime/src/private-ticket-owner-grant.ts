import { QueueRetryAfterError } from './queue-contract.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ScheduledTriggerLaunchOriginSchema } from '@nessie/schemas'
import { prepareActorHumanAuthority, prepareDerivedActorHumanAuthority, consumeActorHumanAuthority } from './actor-human-authority.js'
import type { HumanAuthorityAdmission, HumanAuthorityAdmissionDb, HumanAuthorityDecision } from './uoa-human-admission.js'

const ownerGrantBinding = Symbol('nessie.private-ticket-owner-grant')
type Binding = { readonly organizationId: string; readonly teamId: string; readonly ownerUserId: string;
  readonly origin: string; readonly triggerId: string | null; readonly actor: AuthorizedActionContext }
/** Process-local narrow board/publication authority; never the agent's effective human. */
export type PrivateTicketOwnerGrant = { readonly [ownerGrantBinding]: Binding }

const originOf = (origin: unknown) => {
  const parsed = ScheduledTriggerLaunchOriginSchema.safeParse(origin)
  return parsed.success ? parsed.data : null
}

export const preparePrivateTicketOwnerGrant = async (
  admission: HumanAuthorityAdmission,
  input: { origin: unknown; ownerUserId: string; triggerId?: string },
): Promise<{ decision: HumanAuthorityDecision; grant?: PrivateTicketOwnerGrant }> => {
  const origin = originOf(input.origin)
  if (!origin || origin.userId !== input.ownerUserId) {
    return { decision: { status: 'denied', interactionRequired: true } }
  }
  // The saved origin names a person, not a login: once its proof lapsed, the owner's computer
  // grant or another open sign-in in the same team and epoch stands in, and is admitted live.
  // The owner grant still records the saved origin itself, so every consumer matches it exactly.
  const uoaIdentity = origin.uoaIdentity && admission.personStandIn
    ? await admission.personStandIn({ organizationId: origin.organizationId, teamId: origin.teamId,
      userId: origin.userId, uoaIdentity: origin.uoaIdentity })
    : origin.uoaIdentity
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: origin.userId },
    tenant: { organizationId: origin.organizationId, teamId: origin.teamId },
    actionContext: { requestId: `private-ticket-owner:${input.triggerId ?? 'configuration'}`,
      ...(uoaIdentity ? { uoaIdentity } : {}) } }
  const prepared = await prepareActorHumanAuthority(admission, actor)
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) return { decision: prepared.decision }
  return bindOwnerGrant(origin, input.triggerId, prepared.actorContext, prepared.decision)
}

const bindOwnerGrant = (
  origin: NonNullable<ReturnType<typeof originOf>>, triggerId: string | undefined,
  actor: AuthorizedActionContext, decision: HumanAuthorityDecision,
) => {
  const binding: Binding = Object.freeze({ organizationId: origin.organizationId, teamId: origin.teamId,
    ownerUserId: origin.userId, origin: JSON.stringify(origin), triggerId: triggerId ?? null, actor })
  return { decision, grant: Object.freeze({ [ownerGrantBinding]: binding }) }
}

/** An interactive configuration narrows the already admitted actual owner, outside locks. */
export const preparePrivateTicketOwnerGrantFromActor = async (
  actor: AuthorizedActionContext | undefined, input: { origin: unknown; ownerUserId: string; triggerId?: string },
): Promise<{ decision: HumanAuthorityDecision; grant?: PrivateTicketOwnerGrant }> => {
  const origin = originOf(input.origin)
  if (!actor || !origin || origin.userId !== input.ownerUserId) {
    return { decision: { status: 'denied', interactionRequired: true } }
  }
  const target: AuthorizedActionContext = { actor: { actorType: 'user', actorId: origin.userId },
    tenant: { organizationId: origin.organizationId, teamId: origin.teamId },
    actionContext: { requestId: actor.actionContext.requestId,
      ...(origin.uoaIdentity ? { uoaIdentity: origin.uoaIdentity } : {}) } }
  const prepared = await prepareDerivedActorHumanAuthority(actor, target)
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) return { decision: prepared.decision }
  return bindOwnerGrant(origin, input.triggerId, prepared.actorContext, prepared.decision)
}

/** Under effect locks: exact saved origin and passed transaction custody, no HTTP. */
export const consumePrivateTicketOwnerGrant = async (
  prisma: HumanAuthorityAdmissionDb,
  grant: PrivateTicketOwnerGrant | undefined,
  input: { ownerUserId: string; organizationId: string; teamId: string; origin?: unknown; triggerId?: string },
): Promise<HumanAuthorityDecision | { status: 'expired' }> => {
  const binding = grant?.[ownerGrantBinding]
  if (!binding || binding.ownerUserId !== input.ownerUserId || binding.organizationId !== input.organizationId
    || binding.teamId !== input.teamId) return { status: 'expired' }
  if (input.origin !== undefined || input.triggerId !== undefined) {
    const origin = originOf(input.origin)
    if (!origin || binding.origin !== JSON.stringify(origin)
      || binding.triggerId !== (input.triggerId ?? null)) return { status: 'expired' }
  }
  return consumeActorHumanAuthority(prisma, binding.actor)
}


const configuredGrantCarrier = Symbol('nessie.configured-machine-owner-grant')
type ConfiguredActor = AuthorizedActionContext & {
  [configuredGrantCarrier]?: { readonly grant: PrivateTicketOwnerGrant; readonly binding: string }
}
const machineBinding = (actor: AuthorizedActionContext): string | null => {
  const origin = originOf(actor.actionContext.authorizerOrigin)
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (actor.actor.actorType !== 'agent' || actor.actionContext.effectiveUserId || !origin
    || actor.actionContext.uoaIdentity || actor.tenant.organizationId !== origin.organizationId
    || teamId !== origin.teamId) return null
  return JSON.stringify([actor.actor.actorId, actor.tenant.organizationId, teamId,
    actor.actionContext.ticketWorkId, actor.actionContext.purpose, actor.actionContext.threadId,
    actor.actionContext.machineSourceId, origin])
}

/** Narrow machine authority is separate from the general human actor carrier. */
export const carryPrivateTicketOwnerGrant = (
  actor: AuthorizedActionContext, grant: PrivateTicketOwnerGrant,
): AuthorizedActionContext | null => {
  const binding = machineBinding(actor)
  const owner = grant[ownerGrantBinding]
  if (!binding || !owner
    || JSON.stringify(originOf(actor.actionContext.authorizerOrigin)) !== owner.origin) return null
  const carried: ConfiguredActor = { ...actor,
    [configuredGrantCarrier]: Object.freeze({ grant, binding }) }
  return carried
}

export const privateTicketOwnerGrantForActor = (
  actor: AuthorizedActionContext,
): PrivateTicketOwnerGrant | undefined => {
  const carried = (actor as ConfiguredActor)[configuredGrantCarrier]
  return carried && machineBinding(actor) === carried.binding ? carried.grant : undefined
}

/** Computer binding only: the exact configured owner, never the agent's general human identity.
 * Prepare outside transactions; binders and command delivery consume this original proof again.
 */
export const preparePrivateTicketComputerOwner = async (
  machine: AuthorizedActionContext, ownerUserId: string, expectedOrigin?: unknown,
): Promise<AuthorizedActionContext | null> => {
  const grant = privateTicketOwnerGrantForActor(machine)
  const binding = grant?.[ownerGrantBinding]
  if (!binding || binding.ownerUserId !== ownerUserId
    || expectedOrigin !== undefined && JSON.stringify(originOf(expectedOrigin)) !== binding.origin) return null
  const prepared = await prepareDerivedActorHumanAuthority(binding.actor, binding.actor)
  if (prepared.decision.status === 'unavailable') {
    throw new QueueRetryAfterError('The original computer owner authority is temporarily unavailable.', 60_000)
  }
  return prepared.decision.status === 'allowed' ? prepared.actorContext ?? null : null
}

/** A named screenshot read stays inside the actual work's original owner grant.
 * The callback is used only for that resource; no actor getter or new preparation.
 */
export const withPrivateTicketOwnerAttachmentReader = async (
  prisma: import('@prisma/client').PrismaClient | import('@prisma/client').Prisma.TransactionClient,
  grant: PrivateTicketOwnerGrant | undefined,
  input: { workId: string; taskId: string; projectId: string; attachmentId: string; ownerUserId: string;
    organizationId: string; teamId: string },
  read: (reader: AuthorizedActionContext, attachmentId: string) => Promise<boolean>,
): Promise<boolean> => {
  const binding = grant?.[ownerGrantBinding]
  if (!binding) return false
  const work = await prisma.agentTicketWork.findFirst({ where: { id: input.workId,
    organizationId: input.organizationId, projectId: input.projectId, taskId: input.taskId,
    task: { organizationId: input.organizationId, projectId: input.projectId } },
    select: { ownerOrigin: true, triggerId: true, projectId: true, project: { select: { teamId: true } } } })
  if (!work) return false
  const teamId = work.project.teamId ?? (await prisma.team.findFirst({
    where: { projectId: work.projectId }, select: { id: true } }))?.id
  if (teamId !== input.teamId) return false
  const decision = await consumePrivateTicketOwnerGrant(prisma, grant, { ...input,
    origin: work.ownerOrigin, ...(work.triggerId ? { triggerId: work.triggerId } : {}) })
  if (decision.status !== 'allowed') return false
  if (!await prisma.attachment.count({ where: { id: input.attachmentId,
    organizationId: input.organizationId, removedAt: null } })) return false
  return read(binding.actor, input.attachmentId)
}

/** Read only the named root work's goal through its independently admitted owner grant. */
export const withPrivateTicketOwnerGoalReader = async <T>(
  prisma: import('@prisma/client').PrismaClient,
  grant: PrivateTicketOwnerGrant | undefined,
  input: { workId: string; rootRunId: string; organizationId: string; teamId: string },
  read: (reader: AuthorizedActionContext, entitlements: Extract<HumanAuthorityDecision,
    { status: 'allowed' }>['entitlements']) => Promise<T>,
): Promise<T | undefined> => {
  const binding = grant?.[ownerGrantBinding]
  if (!binding) return undefined
  const work = await prisma.agentTicketWork.findFirst({ where: { id: input.workId,
    organizationId: input.organizationId }, select: { ownerOrigin: true, triggerId: true,
    agentId: true, threadId: true, projectId: true, project: { select: { teamId: true } } } })
  if (!work || !await prisma.run.count({ where: { id: input.rootRunId, ticketWorkId: input.workId,
    agentId: work.agentId, threadId: work.threadId } })) return undefined
  const teamId = work.project.teamId ?? (await prisma.team.findFirst({
    where: { projectId: work.projectId }, select: { id: true } }))?.id
  if (teamId !== input.teamId) return undefined
  const decision = await consumePrivateTicketOwnerGrant(prisma, grant, { ...input,
    ownerUserId: binding.ownerUserId, origin: work.ownerOrigin,
    ...(work.triggerId ? { triggerId: work.triggerId } : {}) })
  if (decision.status !== 'allowed') return undefined
  return read(binding.actor, decision.entitlements)
}

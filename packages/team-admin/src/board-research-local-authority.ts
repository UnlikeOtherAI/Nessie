import type { Prisma, PrismaClient } from '@prisma/client'
import { readRunAuthorityOrigin } from '@nessie/db'
import { captureActorAuthorityReference, TICKET_WORK_PURPOSE, type AuthorizedActionContext, type BoardResearchInputAuthority } from '@nessie/schemas'
import { type HumanAuthorityAdmission } from '@nessie/runtime'
import { BoardResearchAuthorityError, lockBoardResearchAgent, prepareBoardResearchSponsor,
  sameBoardResearchAuthorization } from './board-research-authority.js'
import { lockTicketColumn } from './ticket-work-lock.js'
import { localInferenceTeamShareAllows } from './local-inference-team-share.js'
import { providerInputSourceReceiptsAreAuthorized } from './provider-input-source-authority.js'
import { prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority,
  lockLocalInferenceSelectionAuthority, type PreparedLocalInferenceSelectionAuthority } from './personal-inference-binding-authority.js'
import { personalInferenceAuthorityIsUnavailable } from './personal-inference-authority-error.js'
import { personalInferenceScopePolicyRefusal } from './personal-inference-scope-policy.js'
import { acquireAgentToolPolicyLock } from './agent-tool-policy-core.js'

type Db = PrismaClient | Prisma.TransactionClient
export type BoardResearchLocalScope = {
  runId: string; agentId: string; threadId: string; channelId: string
  organizationId: string; teamId: string; projectId: string; bindingId: string; executorToken: string | null
  expectedActor?: AuthorizedActionContext; bindingRevision?: number; hostEpoch?: number
}
const brand = Symbol('board-research-local-authority')
export type PreparedBoardResearchLocalAuthority = { readonly [brand]: true; readonly sponsorUserId: string }
const sources = new WeakMap<PreparedBoardResearchLocalAuthority, {
  sponsor: Awaited<ReturnType<typeof prepareBoardResearchSponsor>>; scope: BoardResearchLocalScope
  workId: string; original: unknown; bindingRevision: number; hostId: string; hostEpoch: number
  hostRevision: number; model: string; digest: string; ownerUserId: string
  selection: PreparedLocalInferenceSelectionAuthority
}>()
const retained = (capability: PreparedBoardResearchLocalAuthority, scope: BoardResearchLocalScope) => {
  const source = sources.get(capability)
  if (!source) throw new BoardResearchAuthorityError('missing')
  for (const key of ['runId', 'agentId', 'threadId', 'channelId', 'organizationId', 'teamId', 'projectId',
    'bindingId', 'executorToken', 'bindingRevision', 'hostEpoch'] as const) {
    if (source.scope[key] !== scope[key]) throw new BoardResearchAuthorityError('changed')
  }
  return source
}

/** Original sponsorship is separate from the real machine actor, binding editor and host custodian. */
export const prepareBoardResearchLocalSource = async (
  prisma: PrismaClient, scope: BoardResearchLocalScope, admission?: HumanAuthorityAdmission,
): Promise<PreparedBoardResearchLocalAuthority | null> => {
  const original = await readRunAuthorityOrigin(prisma, { runId: scope.runId, organizationId: scope.organizationId })
  const workId = original?.actionContext.purpose === TICKET_WORK_PURPOSE
    ? original.actionContext.ticketWorkId : undefined
  if (!workId) return null
  const work = await prisma.agentTicketWork.findFirst({ where: { id: workId, agentId: scope.agentId,
    organizationId: scope.organizationId, threadId: scope.threadId },
  select: { boardResearchAuthorization: true, triggerId: true } })
  if (!work) throw new BoardResearchAuthorityError('changed')
  if (!work.boardResearchAuthorization) return null
  if (!work.triggerId || original?.actor.actorType !== 'agent' || original.actor.actorId !== scope.agentId
    || original.actionContext.effectiveUserId || original.actionContext.uoaIdentity
    || scope.expectedActor && !sameBoardResearchAuthorization(captureActorAuthorityReference(scope.expectedActor),
      captureActorAuthorityReference(original))) throw new BoardResearchAuthorityError('missing')
  const agent = await prisma.agent.findFirst({ where: { id: scope.agentId, organizationId: scope.organizationId,
    teamId: scope.teamId, localInferenceBindingId: scope.bindingId, provider: 'local/ollama', deletedAt: null,
    agentKind: 'shared', visibility: 'team', systemManaged: false, ownerUserId: { not: null } },
  select: { model: true, ownerUserId: true } })
  const binding = agent?.model ? await prisma.agentLocalInferenceBinding.findFirst({ where: { id: scope.bindingId,
    organizationId: scope.organizationId, agentId: scope.agentId, modelName: agent.model, scopeUserId: '', status: 'active' },
  select: { id: true, revision: true, hostId: true, modelName: true, manifestDigest: true } }) : null
  const host = binding ? await prisma.localInferenceHost.findFirst({ where: { id: binding.hostId,
    organizationId: scope.organizationId, role: 'local_weights', custodianUserId: agent!.ownerUserId!,
    revokedAt: null, pausedAt: null }, select: { id: true, connectionEpoch: true,
      authorizationRevision: true } }) : null
  if (!binding || !host) throw new BoardResearchAuthorityError('local_required')
  if (scope.bindingRevision !== undefined && scope.bindingRevision !== binding.revision
    || scope.hostEpoch !== undefined && scope.hostEpoch !== host.connectionEpoch) throw new BoardResearchAuthorityError('changed')
  const sponsor = await prepareBoardResearchSponsor(prisma,
    { authorization: work.boardResearchAuthorization, triggerId: work.triggerId }, admission)
  if (sponsor.authorization.projectId !== scope.projectId || sponsor.authorization.teamId !== scope.teamId) {
    throw new BoardResearchAuthorityError('changed')
  }
  // The binding editor/host custodian proves their own current standing grant, independently of sponsorship.
  let selection: PreparedLocalInferenceSelectionAuthority
  try {
    selection = await prepareLocalInferenceBindingActivation(prisma, { bindingId: binding.id,
      organizationId: scope.organizationId, teamId: scope.teamId, editorUserId: agent!.ownerUserId!, status: 'active' },
    { humanAuthority: admission })
  } catch (error) {
    throw new BoardResearchAuthorityError(personalInferenceAuthorityIsUnavailable(error) ? 'unavailable' : 'local_required')
  }
  const capability = Object.freeze({ [brand]: true as const, sponsorUserId: sponsor.actorContext.actor.actorId })
  sources.set(capability, { sponsor, scope: { ...scope }, workId, original: captureActorAuthorityReference(original),
    bindingRevision: binding.revision, hostId: host.id, hostEpoch: host.connectionEpoch,
    hostRevision: host.authorizationRevision, model: binding.modelName, digest: binding.manifestDigest,
    ownerUserId: agent!.ownerUserId!, selection })
  await prisma.$transaction(async tx => {
    await lockBoardResearchLocalSource(tx, capability, scope)
    await consumeBoardResearchLocalSource(tx, capability, scope)
  })
  return capability
}

/** Researcher/ticket fences precede existing binding/host fences. No network preparation runs here. */
export const lockBoardResearchLocalSource = async (
  tx: Prisma.TransactionClient, capability: PreparedBoardResearchLocalAuthority, scope: BoardResearchLocalScope,
): Promise<void> => {
  const source = retained(capability, scope)
  await lockBoardResearchAgent(tx, scope.agentId)
  const work = await tx.agentTicketWork.findUnique({ where: { id: source.workId }, select: { taskId: true } })
  if (!work) throw new BoardResearchAuthorityError('changed')
  await lockTicketColumn(tx, work.taskId)
  await tx.$queryRaw`SELECT id FROM runs WHERE id = ${scope.runId}::uuid FOR SHARE`
  await acquireAgentToolPolicyLock(tx, scope.agentId)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`local-inference-policy:${scope.organizationId}`}::text, 0))`
  await tx.$queryRaw`SELECT id FROM agents WHERE id = ${scope.agentId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM agent_local_inference_bindings WHERE id = ${scope.bindingId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM local_inference_hosts WHERE id = ${source.hostId}::uuid FOR SHARE`
  await lockLocalInferenceSelectionAuthority(tx, source.selection)
}

/** Only current original custody and exact rule/work/run/source pins authorize an admission or effect. */
export const consumeBoardResearchLocalSource = async (
  db: Db, capability: PreparedBoardResearchLocalAuthority, scope: BoardResearchLocalScope,
) => {
  const source = retained(capability, scope)
  try {
    const bindingAuthority = await consumeLocalInferenceBindingAuthority(db, { bindingId: scope.bindingId,
      organizationId: scope.organizationId, teamId: scope.teamId, editorUserId: source.ownerUserId, status: 'active' }, source.selection)
    if (await personalInferenceScopePolicyRefusal(db, { organizationId: scope.organizationId, teamId: scope.teamId,
      ownerUserId: source.ownerUserId, entitlements: bindingAuthority.entitlements })) throw new BoardResearchAuthorityError('local_required')
  } catch (error) {
    throw new BoardResearchAuthorityError(personalInferenceAuthorityIsUnavailable(error) ? 'unavailable' : 'local_required')
  }
  const entitlements = await source.sponsor.consume(db, { workId: source.workId })
  const [run, work, binding, host, origin, agent] = await Promise.all([
    db.run.findFirst({ where: { id: scope.runId, agentId: scope.agentId, threadId: scope.threadId,
      ticketWorkId: source.workId, principalUserId: null, cancelRequestedAt: null, pauseRequestedAt: null,
      status: scope.executorToken ? 'running' : 'pending', ...(scope.executorToken ? { executorToken: scope.executorToken,
        localInferenceBindingId: scope.bindingId, localInferenceBindingRevision: source.bindingRevision,
        localInferenceHostId: source.hostId, localInferenceHostEpoch: source.hostEpoch,
        localInferenceModelDigest: source.digest } : {}),
      thread: { channelId: scope.channelId, channel: { organizationId: scope.organizationId,
        projectId: scope.projectId } } },
    select: { id: true } }),
    db.agentTicketWork.findFirst({ where: { id: source.workId, stateReason: null,
      status: { in: ['active', 'parked'] } }, select: { id: true } }),
    db.agentLocalInferenceBinding.findFirst({ where: { id: scope.bindingId, agentId: scope.agentId,
      revision: source.bindingRevision, hostId: source.hostId, modelName: source.model,
      manifestDigest: source.digest, status: 'active' }, select: { id: true } }),
    db.localInferenceHost.findFirst({ where: { id: source.hostId, role: 'local_weights',
      connectionEpoch: source.hostEpoch, authorizationRevision: source.hostRevision,
      pausedAt: null, revokedAt: null }, select: { id: true } }),
    readRunAuthorityOrigin(db, { runId: scope.runId, organizationId: scope.organizationId }),
    db.agent.findFirst({ where: { id: scope.agentId, localInferenceBindingId: scope.bindingId,
      provider: 'local/ollama', model: source.model, ownerUserId: source.ownerUserId, deletedAt: null }, select: { id: true } }),
  ])
  if (!run || !work || !binding || !host || !origin || !agent
    || !sameBoardResearchAuthorization(captureActorAuthorityReference(origin), source.original)) {
    throw new BoardResearchAuthorityError('changed')
  }
  if (capability.sponsorUserId !== source.ownerUserId && !await localInferenceTeamShareAllows(db, {
    agentId: scope.agentId, hostId: source.hostId, organizationId: scope.organizationId, teamId: scope.teamId,
  })) throw new BoardResearchAuthorityError('revoked')
  return { entitlements, actorContext: source.sponsor.actorContext, ownerUserId: source.ownerUserId }
}

/** Fresh original receipt, same source pins: no expired preparation or new source can release old model output. */
export const assertBoardResearchLocalSourceOutput = async (
  prisma: PrismaClient, capability: PreparedBoardResearchLocalAuthority, scope: BoardResearchLocalScope,
  proof: BoardResearchInputAuthority | null, admission?: HumanAuthorityAdmission,
): Promise<void> => {
  const original = retained(capability, scope)
  const current = await prepareBoardResearchLocalSource(prisma, scope, admission)
  const fresh = current ? retained(current, scope) : null
  if (!fresh || !sameBoardResearchAuthorization(original.sponsor.authorization, fresh.sponsor.authorization)
    || original.bindingRevision !== fresh.bindingRevision || original.hostId !== fresh.hostId
    || original.hostEpoch !== fresh.hostEpoch || original.hostRevision !== fresh.hostRevision
    || original.digest !== fresh.digest || original.model !== fresh.model || !proof
    || proof.authorizationId !== fresh.sponsor.authorization.id || proof.workId !== fresh.workId) {
    throw new BoardResearchAuthorityError('changed')
  }
  await prisma.$transaction(async tx => {
    await lockBoardResearchLocalSource(tx, current!, scope)
    const reader = await consumeBoardResearchLocalSource(tx, current!, scope)
    if (!await providerInputSourceReceiptsAreAuthorized(tx, { proof,
      reader: { organizationId: scope.organizationId, teamId: scope.teamId, userId: current!.sponsorUserId },
      allowedPrivateAuthorUserIds: [current!.sponsorUserId, reader.ownerUserId], goalOwner: null,
      runId: scope.runId, threadId: scope.threadId, channelId: scope.channelId,
      actorContext: reader.actorContext, entitlements: reader.entitlements, pinSourceAudience: true })) throw new BoardResearchAuthorityError('changed')
  })
}

/** Identifiers for the retained source proof, never a serializable admission capability. */
export const boardResearchLocalSourceReferences = (capability: PreparedBoardResearchLocalAuthority,
  scope: BoardResearchLocalScope) => {
  const source = retained(capability, scope)
  return { authorizationId: source.sponsor.authorization.id, workId: source.workId }
}

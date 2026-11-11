import { Prisma, type PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { ObservedLocalModelSchema, PersonalInferencePrincipalSchema, ExecutorInferenceSourceSchema,
  canonicalExecutorJson,
  isPersonalInferenceBuiltin, sameExecutorInferenceSource, type UoaSessionIdentity
} from '@nessie/schemas'
import { acquireAgentToolPolicyLock, prepareLocalInferenceSelectionAuthority,
  consumeLocalInferenceSelectionAuthority, lockLocalInferenceSelectionAuthority,
  personalInferenceCloudPolicyAllows, personalInferenceHostSourceIsCurrent,
  personalConnectionModelKey, readPersonalConnectionModel, type PersonalConnectionModelChoice,
  type PersonalInferenceAuthorityDeps } from '@nessie/team-admin'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, resolveScopedSetting } from '@nessie/runtime'

export class PersonalConnectionModelError extends Error {
  override readonly name = 'PersonalConnectionModelError'
  constructor(readonly code: 'NOT_FOUND' | 'MODEL_CHANGED' | 'CHOICE_CONFLICT' | 'CONNECTION_BUSY'
    | 'POLICY_DENIED' | 'AUTHORITY_UNAVAILABLE', message: string) { super(message) }
}

type Input = { organizationId: string; teamId: string; editorUserId: string; hostId: string;
  editorUoaIdentity?: UoaSessionIdentity; config: NessieConfig;
  expectedRevision: number; modelName: string; manifestDigest: string }
const ownerHost = (input: Input) => ({ id: input.hostId, organizationId: input.organizationId,
  custodianUserId: input.editorUserId, role: 'chatgpt', personalTeamId: input.teamId, revokedAt: null })
const choiceScope = (input: Input) => ({ organizationId: input.organizationId,
  hostId: input.hostId, ownerUserId: input.editorUserId })

/** One explicit connection choice updates its owner's private bindings atomically.
 * Existing run snapshots are never rewritten or routed to a substitute model. */
export const selectPersonalConnectionModel = async (prisma: PrismaClient, input: Input,
  deps: PersonalInferenceAuthorityDeps = {}): Promise<PersonalConnectionModelChoice> => {
  if (!await prisma.localInferenceHost.findFirst({ where: ownerHost(input), select: { id: true } })) {
    throw new PersonalConnectionModelError('NOT_FOUND', 'ChatGPT connection not found.')
  }
  let authority: Awaited<ReturnType<typeof prepareLocalInferenceSelectionAuthority>>
  try { authority = await prepareLocalInferenceSelectionAuthority(prisma, input, deps) }
  catch { throw new PersonalConnectionModelError('AUTHORITY_UNAVAILABLE', 'Your connection could not be verified.') }
  const prior = await prisma.agentLocalInferenceBinding.findMany({ where: { hostId: input.hostId,
    organizationId: input.organizationId, status: 'active' }, select: { agentId: true } })
  const agentIds = [...new Set(prior.map(binding => binding.agentId))].sort()
  return prisma.$transaction(async tx => {
    // Save and attempt admission take agent locks before the shared policy lock.
    for (const agentId of agentIds) await acquireAgentToolPolicyLock(tx, agentId)
    await lockLocalInferenceSelectionAuthority(tx, authority)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(
      hashtextextended(${'local-inference-policy:' + input.organizationId}::text, 0))`
    let principal: Awaited<ReturnType<typeof consumeLocalInferenceSelectionAuthority>>['principal']
    try { principal = (await consumeLocalInferenceSelectionAuthority(tx, input, authority)).principal }
    catch { throw new PersonalConnectionModelError('AUTHORITY_UNAVAILABLE', 'Your connection could not be verified.') }
    if (!principal) throw new PersonalConnectionModelError('AUTHORITY_UNAVAILABLE', 'Your connection could not be verified.')
    const host = await tx.localInferenceHost.findFirst({ where: ownerHost(input) })
    const inventory = ObservedLocalModelSchema.array().safeParse(host?.inventory)
    const model = inventory.success ? inventory.data.find(item => item.name === input.modelName
      && item.manifestDigest === input.manifestDigest && item.inferenceSource?.kind === 'chatgpt'
      && item.inferenceSource.profileId === host?.personalProfileId) : undefined
    const freshAfter = Date.now() - 60_000
    if (!host || host.pausedAt || !host.lastSeenAt || host.lastSeenAt.getTime() <= freshAfter
      || !host.inventoryObservedAt || host.inventoryObservedAt.getTime() <= freshAfter
      || !model?.providerModelId || !model.numCtxCap || !model.maxOutputTokens
      || !model.capabilities.includes('text') || model.remoteHost !== null || model.remoteModel !== null
      || !model.inferenceSource || !await personalInferenceHostSourceIsCurrent(tx, {
        hostId: host.id, organizationId: input.organizationId, ownerUserId: input.editorUserId,
        source: model.inferenceSource })) {
      throw new PersonalConnectionModelError('MODEL_CHANGED', 'Reconnect the computer and refresh its models.')
    }
    const policy = await resolveScopedSetting<boolean>(tx, { organizationId: input.organizationId,
      teamId: input.teamId, userId: input.editorUserId }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
    if (policy.value !== true || !await personalInferenceCloudPolicyAllows(tx, { organizationId: input.organizationId,
      teamId: input.teamId, modelName: model.name, providerModelId: model.providerModelId })) {
      throw new PersonalConnectionModelError('POLICY_DENIED', 'This model is not allowed in this team.')
    }
    const scope = choiceScope(input)
    const current = await readPersonalConnectionModel(tx, scope)
    if ((current?.revision ?? 0) !== input.expectedRevision) throw new PersonalConnectionModelError(
      'CHOICE_CONFLICT', 'The connection choice changed. Refresh and choose again.')
    const bindings = await tx.agentLocalInferenceBinding.findMany({ where: { hostId: input.hostId,
      organizationId: input.organizationId, status: 'active' } })
    if (bindings.some(binding => !agentIds.includes(binding.agentId))) throw new PersonalConnectionModelError(
      'CHOICE_CONFLICT', 'The agents using this connection changed. Refresh and choose again.')
    const agents = await tx.agent.findMany({ where: { id: { in: agentIds }, deletedAt: null,
      OR: [{ organizationId: input.organizationId, ownerUserId: input.editorUserId,
        teamId: input.teamId, visibility: 'private' }, { systemManaged: true,
        OR: [{ organizationId: input.organizationId }, { organizationId: null }] }] } })
    const eligible = bindings.filter(binding => {
      const agent = agents.find(item => item.id === binding.agentId)
      const saved = PersonalInferencePrincipalSchema.safeParse(binding.personalPrincipal)
      const source = ExecutorInferenceSourceSchema.safeParse(binding.inferenceSource)
      return agent && (agent.systemManaged ? isPersonalInferenceBuiltin(agent)
        && binding.scopeUserId === input.editorUserId : binding.scopeUserId === ''
          && agent.provider === 'executor/chatgpt' && agent.localInferenceBindingId === binding.id)
        && saved.success && canonicalExecutorJson(saved.data) === canonicalExecutorJson(principal)
        && source.success && sameExecutorInferenceSource(model.inferenceSource, source.data)
    })
    // Do not interrupt a turn that has already pinned this connection. New
    // admissions serialize on the policy lock and still validate exact revisions.
    if (eligible.length && await tx.run.findFirst({ where: { localInferenceBindingId: {
      in: eligible.map(binding => binding.id) }, status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] } },
    select: { id: true } })) throw new PersonalConnectionModelError('CONNECTION_BUSY',
      'Wait for tasks using this connection to finish, then choose the model again.')
    const choice: PersonalConnectionModelChoice = { revision: (current?.revision ?? 0) + 1,
      modelName: model.name, displayName: model.displayName ?? model.providerModelId,
      manifestDigest: model.manifestDigest, providerModelId: model.providerModelId,
      inferenceSource: model.inferenceSource }
    for (const binding of eligible) {
      await tx.agentLocalInferenceBinding.update({ where: { id: binding.id }, data: {
        modelName: model.name, manifestDigest: model.manifestDigest, numCtx: model.numCtxCap,
        capabilitySnapshot: { capabilities: model.capabilities, reportedAt: model.reportedAt,
          providerModelId: model.providerModelId, maxOutputTokens: model.maxOutputTokens,
          ...(model.identitySource ? { identitySource: model.identitySource } : {}),
          ...(model.modelRevision ? { modelRevision: model.modelRevision } : {}) },
        revision: { increment: 1 },
      } })
      await tx.agent.updateMany({ where: { id: binding.agentId, organizationId: input.organizationId,
        ownerUserId: input.editorUserId, teamId: input.teamId, visibility: 'private',
        provider: 'executor/chatgpt', localInferenceBindingId: binding.id }, data: { model: model.name } })
      await tx.modelSubscriptionAgentGrant.updateMany({ where: { organizationId: input.organizationId,
        scopeUserId: input.editorUserId, agentId: binding.agentId, provider: 'executor/chatgpt',
        localInferenceBindingId: binding.id }, data: { model: model.name } })
    }
    const key = personalConnectionModelKey(input.hostId)
    const existing = await tx.scopedSetting.findFirst({ where: { organizationId: input.organizationId,
      scope: 'user', userId: input.editorUserId, key }, select: { id: true } })
    const data = { value: choice as Prisma.InputJsonValue, updatedByUserId: input.editorUserId }
    if (existing) await tx.scopedSetting.update({ where: { id: existing.id }, data })
    else await tx.scopedSetting.create({ data: { ...data, organizationId: input.organizationId,
      scope: 'user', userId: input.editorUserId, key } })
    return choice
  })
}

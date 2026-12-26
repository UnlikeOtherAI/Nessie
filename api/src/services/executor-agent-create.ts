import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { AgentRecordSchema } from '@nessie/schemas'
import { activateLocalInferenceBinding, createAgentRecord, prepareLocalInferenceSelectionAuthority,
  lockLocalInferenceSelectionAuthority,
  type PersonalInferenceAuthorityDeps, type AgentEditActor,
  type CreateAgentRecordInput } from '@nessie/team-admin'
import { LocalInferenceBindingError, prepareLocalInferenceBindingInTransaction,
  type PrepareLocalInferenceBindingInput } from './local-inference-bindings.js'

/** Agent, private home and exact observed model consent publish in one transaction. */
export const createExecutorAgentRecord = async (
  prisma: PrismaClient,
  input: CreateAgentRecordInput,
  actor: AgentEditActor,
  selection: Pick<PrepareLocalInferenceBindingInput, 'hostId' | 'modelName' | 'manifestDigest' | 'ownPlanForTeam'>,
  config: NessieConfig, deps: PersonalInferenceAuthorityDeps = {},
) => {
  if (!input.visibility || !actor.teamId || input.ownerUserId !== actor.userId
    || input.organizationId !== actor.organizationId || input.teamId !== actor.teamId) {
    throw new LocalInferenceBindingError('PRIVATE_OWNER_REQUIRED', 'Choose an agent inside your selected team.')
  }
  const visibility = input.visibility
  const authority = await prepareLocalInferenceSelectionAuthority(prisma, { ...selection, config,
    organizationId: actor.organizationId, teamId: actor.teamId, editorUserId: actor.userId,
    editorUoaIdentity: actor.uoaIdentity }, deps).catch(() => {
      throw new LocalInferenceBindingError('ENTITLEMENT_UNAVAILABLE',
        'The original editor and computer authority could not be verified.')
    })
  return prisma.$transaction(async tx => {
    await lockLocalInferenceSelectionAuthority(tx, authority)
    if (visibility === 'team') {
      if (input.sourceActor?.actor.actorType !== 'user' || input.sourceActor.actor.actorId !== actor.userId) {
        throw new LocalInferenceBindingError('POLICY_DENIED', 'Only the computer owner can choose this model.')
      }
      const host = await tx.localInferenceHost.findFirst({ where: { id: selection.hostId,
        organizationId: input.organizationId, role: 'local_cli', cliEngine: 'codex' }, select: { id: true } })
      if (!host) throw new LocalInferenceBindingError('POLICY_DENIED', 'Choose an approved team Codex connection.')
    }
    const created = await createAgentRecord(tx, { ...input, provider: undefined, model: undefined,
      modelSubscriptionId: null })
    const agent = await tx.agent.findUniqueOrThrow({ where: { id: created.id } })
    const prepared = await prepareLocalInferenceBindingInTransaction(tx, {
      ...selection, agentId: agent.id, config, editorUserId: actor.userId,
      editorUoaIdentity: actor.uoaIdentity,
      organizationId: actor.organizationId, selectedTeamId: actor.teamId,
    }, authority)
    const active = await activateLocalInferenceBinding(tx, {
      actor: { ...actor, sourceActor: input.sourceActor }, authority, agent: { ...agent, visibility },
      bindingId: prepared.bindingId, organizationId: actor.organizationId,
      scopeUserId: '', teamId: actor.teamId, config })
    await tx.agent.update({ where: { id: agent.id }, data: { provider: active.provider,
      model: active.modelName, localInferenceBindingId: active.id, modelSubscriptionId: null } })
    return AgentRecordSchema.parse({ ...created, provider: active.provider,
      model: active.modelName, localInferenceBindingId: active.id })
  })
}

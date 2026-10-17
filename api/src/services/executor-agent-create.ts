import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { AgentRecordSchema } from '@nessie/schemas'
import { activateLocalInferenceBinding, createAgentRecord, prepareAgentOwnerMutationRead,
  withAgentOwnerProjection, type AgentEditActor,
  type CreateAgentRecordInput, type UoaRosterDeps } from '@nessie/team-admin'
import { LocalInferenceBindingError, prepareLocalInferenceBindingInTransaction,
  type PrepareLocalInferenceBindingInput } from './local-inference-bindings.js'

/** Agent, private home and exact observed model consent publish in one transaction. */
export const createExecutorAgentRecord = async (
  prisma: PrismaClient,
  input: CreateAgentRecordInput,
  actor: AgentEditActor,
  selection: Pick<PrepareLocalInferenceBindingInput, 'hostId' | 'modelName' | 'manifestDigest'>,
  config: NessieConfig,
  ownerRosterDeps: UoaRosterDeps = {},
) => {
  if (input.visibility !== 'private' || !actor.teamId || input.ownerUserId !== actor.userId
    || input.organizationId !== actor.organizationId || input.teamId !== actor.teamId) {
    throw new LocalInferenceBindingError('PRIVATE_OWNER_REQUIRED', 'Choose a private agent inside your selected team.')
  }
  const ownerActor = {
    userId: actor.userId,
    ...(actor.uoaIdentity ? { uoaIdentity: actor.uoaIdentity } : {}),
  }
  const ownerRead = await prepareAgentOwnerMutationRead(prisma, {
    organizationId: actor.organizationId,
    teamId: actor.teamId,
    actor: ownerActor,
    ownerUserIds: [actor.userId],
    authorizeOwnerUserId: actor.userId,
  }, ownerRosterDeps)
  const created = await prisma.$transaction(async tx => {
    const created = await createAgentRecord(tx, { ...input, provider: undefined, model: undefined,
      modelSubscriptionId: null, ownerActor, preparedOwnerRoster: ownerRead.preparedRoster }, ownerRosterDeps)
    const agent = await tx.agent.findUniqueOrThrow({ where: { id: created.id } })
    const prepared = await prepareLocalInferenceBindingInTransaction(tx, {
      ...selection, agentId: agent.id, config, editorUserId: actor.userId,
      editorUoaIdentity: actor.uoaIdentity ? { subject: actor.uoaIdentity.subject,
        tokenVersion: actor.uoaIdentity.tokenVersion } : undefined,
      organizationId: actor.organizationId, selectedTeamId: actor.teamId,
    })
    const active = await activateLocalInferenceBinding(tx, { actor, agent: { ...agent, visibility: 'private' },
      bindingId: prepared.bindingId, organizationId: actor.organizationId,
      scopeUserId: '', teamId: actor.teamId, config })
    await tx.agent.update({ where: { id: agent.id }, data: { provider: active.provider,
      model: active.modelName, localInferenceBindingId: active.id, modelSubscriptionId: null } })
    return AgentRecordSchema.parse({ ...created, provider: active.provider,
      model: active.modelName, localInferenceBindingId: active.id })
  })
  return withAgentOwnerProjection(created, input.ownerUserId, ownerRead.ownerProfiles)
}

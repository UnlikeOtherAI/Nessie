import { Prisma, type PrismaClient } from '@prisma/client'
import { PersonalInferenceAutomationGrantSchema } from '@nessie/schemas'
import { acquireAgentToolPolicyLock, lockLocalInferenceSelectionAuthority } from '@nessie/team-admin'
import { reconcilePersonalAutomationAttempts } from './personal-automation-reconciliation.js'
import { readPrivatePersonalAutomation, readPersonalAutomationSource,
  refusePersonalAutomation, type PersonalAutomationScope } from './personal-automation-source.js'

/** Explicit owner action; never inferred from trigger authorship or a model tool call. */
export const setPersonalAutomationAuthorization = async (prisma: PrismaClient,
  input: PersonalAutomationScope & { authorize: boolean; expectedRevision: number }) => {
const preparedSource = input.authorize ? await readPersonalAutomationSource(prisma, input,
  await readPrivatePersonalAutomation(prisma, input)) : null
return prisma.$transaction(async tx => {
  if (preparedSource) await lockLocalInferenceSelectionAuthority(tx, preparedSource.authority)
  const trigger = await readPrivatePersonalAutomation(tx, input)
  await acquireAgentToolPolicyLock(tx, trigger.agentId)
  await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${trigger.id}::uuid FOR UPDATE`
  const current = await readPrivatePersonalAutomation(tx, input)
  if (current.agentId !== trigger.agentId
    || current.personalInferenceAuthorizationRevision !== input.expectedRevision) refusePersonalAutomation()
  const revision = input.expectedRevision + 1
  if (!input.authorize) {
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: {
      personalInferenceAuthorization: Prisma.DbNull, personalInferenceAuthorizationRevision: revision,
    } })
    return { revision, authorized: false, grant: null }
  }
  const context = await readPersonalAutomationSource(tx, input, current, preparedSource?.authority)
  if (!context) refusePersonalAutomation()
  const { source, principal, binding, model, definitionDigest } = context
  const grant = PersonalInferenceAutomationGrantSchema.parse({ version: 1, automationId: trigger.id, revision,
    agentId: current.agentId, principal, inferenceSource: source,
    bindingId: binding.id, bindingRevision: binding.revision,
    hostId: binding.hostId, modelName: model.name, modelDigest: model.manifestDigest,
    backgroundConsentRevision: model.personalBackgroundConsentRevision, definitionDigest })
  await tx.agentTrigger.update({ where: { id: trigger.id }, data: { personalInferenceAuthorization: grant,
    personalInferenceAuthorizationRevision: revision } })
  return { revision, authorized: true, grant }
}).then(async result => {
  // Never acquire original run locks while the grant writer holds its agent
  // and trigger locks. Durable grant revision covers a crash after this commit.
  await reconcilePersonalAutomationAttempts(prisma, { automationId: input.triggerId })
  return result
})

}

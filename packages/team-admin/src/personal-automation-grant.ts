import type { Prisma, PrismaClient } from '@prisma/client'
import { hashJsonValue } from '@nessie/runtime'
import { PersonalInferenceAutomationGrantSchema, sameExecutorInferenceSource,
  type PersonalInferencePrincipal, type PersonalInferenceRunSnapshot } from '@nessie/schemas'

type Definition = { agentId: string | null; type: string; config: Prisma.JsonValue;
  targetChannelId: string | null; targetThreadId: string | null }

/** The writer and consumers hash the same definition without copying its prompt. */
export const personalAutomationDefinitionDigest = (definition: Definition): string => hashJsonValue({
  agentId: definition.agentId, type: definition.type, config: definition.config,
  targetChannelId: definition.targetChannelId, targetThreadId: definition.targetThreadId,
})

/** Current product permission only; callers separately verify live native consent and private custody. */
export const readPersonalAutomationGrant = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    automationId: string; principal: PersonalInferencePrincipal;
    binding: Pick<PersonalInferenceRunSnapshot, 'inferenceSource' | 'bindingId' | 'bindingRevision'
      | 'hostId' | 'modelName' | 'modelDigest'>;
    agentId: string; rootThreadId: string; rootChannelId: string;
    backgroundConsentRevision: number | null; authorizationRevision?: number; lock?: true;
  },
) => {
  if (input.binding.inferenceSource.kind !== 'chatgpt'
    || input.backgroundConsentRevision !== input.binding.inferenceSource.consentRevision) return null
  if (input.lock) await prisma.$queryRaw`SELECT id FROM agent_triggers
    WHERE id = ${input.automationId}::uuid FOR SHARE`
  const trigger = await prisma.agentTrigger.findFirst({ where: { id: input.automationId,
    agentId: input.agentId, type: 'scheduled' }, select: {
    id: true, agentId: true, type: true, config: true, targetChannelId: true, targetThreadId: true,
    personalInferenceAuthorization: true, personalInferenceAuthorizationRevision: true,
  } })
  const parsed = PersonalInferenceAutomationGrantSchema.safeParse(trigger?.personalInferenceAuthorization)
  if (!trigger || !parsed.success) return null
  const grant = parsed.data, binding = input.binding
  if (grant.automationId !== trigger.id || grant.agentId !== input.agentId
    || grant.revision !== trigger.personalInferenceAuthorizationRevision
    || input.authorizationRevision !== undefined && grant.revision !== input.authorizationRevision
    || hashJsonValue(grant.principal) !== hashJsonValue(input.principal)
    || !sameExecutorInferenceSource(grant.inferenceSource, binding.inferenceSource)
    || grant.bindingId !== binding.bindingId || grant.bindingRevision !== binding.bindingRevision
    || grant.hostId !== binding.hostId || grant.modelName !== binding.modelName
    || grant.modelDigest !== binding.modelDigest
    || grant.backgroundConsentRevision !== input.backgroundConsentRevision
    || grant.definitionDigest !== personalAutomationDefinitionDigest(trigger)
    || trigger.targetChannelId !== null && trigger.targetChannelId !== input.rootChannelId
    || (trigger.targetThreadId !== null ? trigger.targetThreadId !== input.rootThreadId
      : trigger.targetChannelId === null)) return null
  return grant
}

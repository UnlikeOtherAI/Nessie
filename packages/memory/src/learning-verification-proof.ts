import type { PrismaClient } from '@prisma/client'
import { requestHash, VerificationSchema, type MemoryBinding, type MemorySource } from '@remember-ninja/learning'
import { RunIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { FIXTURE_CHECKER, FIXTURE_POLICY } from './learning-evaluation-contract.js'
import { rememberActorIdentity } from './remember-identity.js'
import type { ExternalRememberSourceLoader } from './remember-sources.js'

export const evaluationOwnerHash = (actorContext: AuthorizedActionContext, agentId: string): string => {
  const { actor, identity, teamId, userId } = rememberActorIdentity(actorContext)
  return requestHash({ organizationId: actor.tenant.organizationId, teamId, userId, agentId, identity })
}

/** No caller flag can attest a result; only the exact immutable checker-issued payload matches. */
export const resolveLearningVerificationHash = async (
  prisma: PrismaClient,
  input: { binding: MemoryBinding; actorContext: AuthorizedActionContext; endpoint: unknown;
    allowedSources: readonly MemorySource[]; allowedRevisionIds: readonly string[] },
): Promise<string | null> => {
  if (input.endpoint !== 'verify' || input.binding.operation !== 'memory.write') return null
  const proof = await prisma.learningEvaluationProof.findFirst({ where: {
    bodyHash: input.binding.bodyHash, organizationId: input.binding.localOrganizationId,
    agentId: input.binding.agentId, ownerHash: evaluationOwnerHash(input.actorContext,
      input.binding.agentId), revokedAt: null,
  } })
  if (!proof) return null
  const parsed = VerificationSchema.safeParse(proof.verification)
  const observation = proof.observation as { outcome?: unknown; caseId?: unknown; arm?: unknown;
    checkerVersion?: unknown; interventions?: unknown; environmentFingerprint?: unknown;
    executorKind?: unknown }
  if (!parsed.success || parsed.data.verificationId !== proof.id || parsed.data.runId !== proof.fixtureRunId
    || parsed.data.kind !== 'held_out_evaluation' || parsed.data.checkerVersion !== FIXTURE_CHECKER
    || observation.executorKind !== 'model'
    || parsed.data.outcomeEvidence.length !== 1
    || parsed.data.outcomeEvidence[0]?.id !== proof.id
    || parsed.data.outcomeEvidence[0]?.revision !== proof.observationHash
    || parsed.data.policyVersion !== FIXTURE_POLICY || observation.checkerVersion !== FIXTURE_CHECKER
    || parsed.data.outcome !== observation.outcome || parsed.data.interventions !== observation.interventions
    || parsed.data.environmentFingerprint !== observation.environmentFingerprint
    || parsed.data.caseId !== `${observation.caseId}:${observation.arm}`
    || !parsed.data.freshConversation || !parsed.data.freshBrowserSession
    || parsed.data.productionMaterialisation !== (observation.arm === 'memory')
    || requestHash(proof.observation) !== proof.observationHash
    || requestHash({ endpoint: 'verify', body: parsed.data }) !== input.binding.bodyHash
    || !input.allowedRevisionIds.includes(parsed.data.revisionId)
    || !parsed.data.outcomeEvidence.every(source => input.allowedSources.some(allowed =>
      requestHash(allowed) === requestHash(source)))) return null
  return requestHash(parsed.data)
}

/** Registered fixture proofs are the only artifact family this adapter admits. */
export const learningEvaluationSourceLoader = (prisma: PrismaClient): ExternalRememberSourceLoader =>
  async ({ source, binding, actorContext }) => {
    if (source.kind !== 'artifact' || source.rootId !== source.id || source.epoch !== 0 || !RunIdSchema.safeParse(source.id).success) return null
    const { actor, identity, userId, teamId } = rememberActorIdentity(actorContext)
    const proof = await prisma.learningEvaluationProof.findFirst({ where: {
      id: source.id, organizationId: actor.tenant.organizationId, agentId: binding.agentId, revokedAt: null,
    } })
    if (!proof || proof.observationHash !== source.revision
      || requestHash(proof.observation) !== source.revision) return null
    const cohort = proof.scope === 'personal'
      ? { scope: 'personal', organizationId: identity.organizationId, agentId: binding.agentId,
        subject: identity.subject, teamId: identity.teamId }
      : { scope: 'shared', organizationId: identity.organizationId, agentId: binding.agentId, subject: null,
        teamId: identity.teamId }
    if (requestHash(cohort) !== proof.cohortHash) return null
    return { source, content: JSON.stringify(proof.observation),
      basis: [{ scopeType: proof.scope === 'personal' ? 'user' : 'team',
        scopeId: proof.scope === 'personal' ? userId : teamId }],
      channelId: `evaluation:${proof.id}`, teamId, publicChannel: proof.scope === 'shared',
      humanAuthorId: proof.scope === 'personal' ? userId : null,
      disclosureSources: proof.scope === 'personal'
        ? [{ sourceChannelId: `evaluation:${proof.id}`, sourceAuthorUserId: userId }] : [],
    }
  }

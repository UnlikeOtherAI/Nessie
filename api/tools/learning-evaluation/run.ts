import { randomUUID } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'
import type { Browser } from 'playwright-core'
import { VerificationSchema, requestHash, type RememberLearningClient } from '@remember-ninja/learning'
import { evaluationOwnerHash, rememberActorIdentity, renderLearningMaterialisations } from '@nessie/memory'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { observeFixtureTrial } from './browser-fixture.js'
import { FixtureRequestSchema, assertFixtureMaterialisation, EVALUATION_BUDGET,
  FIXTURE_CHECKER, FIXTURE_POLICY, type FixtureDriver } from './contract.js'

/** Machine-only entry point. Drivers select actions; they cannot supply outcome/freshness evidence. */
export const runLearningFixtureEvaluation = async (deps: {
  prisma: PrismaClient; browser: Browser; client: Pick<RememberLearningClient, 'call'>;
  actorContext: AuthorizedActionContext; agentId: string; driverFactory: () => FixtureDriver;
}, untrustedRequest: unknown) => {
  const request = FixtureRequestSchema.parse(untrustedRequest)
  const materialised = await deps.client.call('materialise', {
    revisionId: request.revisionId, mode: 'evaluation', maxTokens: EVALUATION_BUDGET.maxContextTokens,
  })
  if (materialised.status !== 'materialised') throw new Error('evaluation_bundle_not_materialised')
  assertFixtureMaterialisation(request, materialised)
  const { actor, identity, teamId, userId } = rememberActorIdentity(deps.actorContext)
  const revision = materialised.revision
  const cohort = revision.cohort
  if (cohort.organizationId !== identity.organizationId || cohort.agentId !== deps.agentId
    || cohort.teamId !== identity.teamId || (cohort.scope === 'personal' && cohort.subject !== identity.subject)) {
    throw new Error('evaluation_cohort_mismatch')
  }
  const runId = randomUUID()
  const instructions = request.arm === 'memory' ? renderLearningMaterialisations([materialised])!
    : request.arm === 'profile' ? 'You are a careful assistant. Work in the read-only browser and follow the user’s task.' : ''
  const observed = await observeFixtureTrial(deps.browser, request, instructions, deps.driverFactory)
  // Re-read the exact bundle through the same canonical materialisation service.
  // A mid-trial edit/revocation cannot be relabeled as a result for the new bytes.
  const current = await deps.client.call('materialise', {
    revisionId: request.revisionId, mode: 'evaluation', maxTokens: EVALUATION_BUDGET.maxContextTokens,
  })
  if (current.status !== 'materialised') throw new Error('evaluation_bundle_withdrawn')
  assertFixtureMaterialisation(request, current)
  if (current.revision.canonicalHash !== revision.canonicalHash) throw new Error('evaluation_bundle_changed')
  const verificationId = randomUUID()
  const observation = { ...observed.observation, contextTokens: request.arm === 'memory'
    ? materialised.estimatedTokens : Math.ceil(instructions.length / 4),
  // Measured contract execution is not a claim of model or Browserbase effectiveness.
  effectivenessClaim: false }
  const observationHash = requestHash(observation)
  const verification = VerificationSchema.parse({
    verificationId, revisionId: revision.revisionId, canonicalHash: revision.canonicalHash,
    bundleHash: revision.bundleHash, policyVersion: FIXTURE_POLICY, caseId: `${request.caseId}:${request.arm}`,
    kind: 'held_out_evaluation', runId, checkerVersion: FIXTURE_CHECKER,
    outcome: observed.outcome, outcomeEvidence: [{ kind: 'artifact', id: verificationId, rootId: verificationId,
      revision: observationHash, epoch: 0 }], interventions: observed.interventions,
    freshConversation: true, freshBrowserSession: true, productionMaterialisation: request.arm === 'memory',
    environmentFingerprint: observation.environmentFingerprint,
  })
  await deps.prisma.learningEvaluationProof.create({ data: {
    id: verificationId, organizationId: actor.tenant.organizationId, agentId: deps.agentId, scope: cohort.scope,
    ownerHash: evaluationOwnerHash(deps.actorContext, deps.agentId), cohortHash: requestHash(cohort),
    teamId, userId: cohort.scope === 'personal' ? userId : null,
    bodyHash: requestHash({ endpoint: 'verify', body: verification }), fixtureRunId: runId,
    fixtureConversationId: observed.conversationId, fixtureBrowserSessionId: observed.browserSessionId,
    verification: verification as Prisma.InputJsonObject,
    observation: observation as unknown as Prisma.InputJsonObject, observationHash,
  } })
  // Failure/unknown observations are retained too. The broker's source callback
  // attests only this exact stored payload, never a caller's success flag.
  if (observation.executorKind === 'model') await deps.client.call('verify', verification)
  return { verification, observation }
}

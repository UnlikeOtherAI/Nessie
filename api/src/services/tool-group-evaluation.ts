import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { ToolGroupEvaluationSelectorSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { checkBudget, createInferenceService, recordInferenceUsage, type LedgerIdentityService,
  type LedgerInvocation } from '@nessie/runtime'
import { assertAgentModelSelection } from '@nessie/team-admin'
import { evaluateToolGroupTrial, getToolGroupEvaluationManifest, validateToolGroupTrialSelector,
  type ToolGroupInferenceEvent } from '@nessie/worker/tool-groups'

import { requireToolGroupEvaluationAuthority, toolGroupEvaluationScope,
  ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'
import { claimToolGroupEvaluation, evaluationJson, readToolGroupEvaluation,
  toolGroupEvaluationRecord, writeToolGroupEvaluation } from './tool-group-evaluation-store.js'

export type ToolGroupEvaluationDeps = {
  prisma: PrismaClient
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  sourceRevision?: string | null
  authorize?: Parameters<typeof requireToolGroupEvaluationAuthority>[0]['authorize']
  createInference?: typeof createInferenceService
  recordUsage?: typeof recordInferenceUsage
  validateModel?: typeof assertAgentModelSelection
  budget?: typeof checkBudget
  evaluate?: typeof evaluateToolGroupTrial
}

const authority = (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext, spend = false) =>
  requireToolGroupEvaluationAuthority({ ...deps, actor, baseUrl: deps.config.baseUrl, spend })

export const readToolGroupEvaluationManifest = async (
  deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext,
) => {
  await authority(deps, actor)
  return getToolGroupEvaluationManifest()
}

export const getToolGroupEvaluationResult = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, trialId: string) => {
  // Normal request authentication refreshes membership; readback also checks the original human and team.
  await authority(deps, actor)
  return toolGroupEvaluationRecord(await readToolGroupEvaluation(deps.prisma, toolGroupEvaluationScope(actor), trialId))
}

/** One durable selector claim, one bounded fixture evaluation, and no retries, fallback or business handlers. */
export const runToolGroupEvaluation = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, received: unknown) => {
  const selector = ToolGroupEvaluationSelectorSchema.parse(received)
  let trial: ReturnType<typeof validateToolGroupTrialSelector>
  try { trial = validateToolGroupTrialSelector(selector) } catch {
    throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_INVALID', 'Choose an exact selector from the current bank.', 400)
  }
  const admitted = await authority(deps, actor)
  // Read an already claimed result before catalog/budget validation: a later model disable or exhausted budget
  // must not hide its receipt. A started row remains unknown/busy; it never enters inference again.
  const existing = await deps.prisma.toolGroupEvaluationTrial.findFirst({ where: {
    organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId, trialId: selector.trialId,
  } })
  if (existing) {
    const owned = await readToolGroupEvaluation(deps.prisma, admitted.scope, selector.trialId)
    if (owned.bankHash !== selector.bankHash || owned.caseId !== selector.caseId
      || owned.variantId !== selector.variantId
      || owned.modelPreset !== selector.modelPreset || owned.repeat !== selector.repeat) {
      throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_CONFLICT', 'The stable trial identity names a different selector.', 409)
    }
    return toolGroupEvaluationRecord(owned)
  }
  const spending = await authority(deps, actor, true)
  await (deps.validateModel ?? assertAgentModelSelection)(deps.prisma, {
    config: deps.config, organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId,
    actingUserId: admitted.scope.createdByUserId, provider: trial.profile.serviceId, model: trial.profile.modelName,
    requestHeaders: spending.headers,
  })
  const budget = await (deps.budget ?? checkBudget)(deps.prisma, actor.tenant, { isHuman: true })
  if (budget.action === 'block') throw new ToolGroupEvaluationError('EVALUATION_BUDGET_BLOCKED', budget.reason, 402)
  const claim = await claimToolGroupEvaluation(deps.prisma, admitted.scope, selector, deps.sourceRevision ?? null)
  if (!claim.claimed) return toolGroupEvaluationRecord(claim.row)

  const journal: ToolGroupInferenceEvent[] = []
  const invocationIds = new Set<string>()
  const usageEventIds = new Set<string>()
  let meteringStatus: 'not_recorded' | 'recorded' | 'unknown' = 'not_recorded'
  let client: ReturnType<typeof createInferenceService> | undefined
  const settings = getToolGroupEvaluationManifest().settings
  let inferenceCount = 0
  const adapterCapabilities: Array<{ model: string; toolCallingMode: string; supportsStreaming: boolean }> = []
  const writeUsage = async (invocations: LedgerInvocation[], usage: typeof admitted.usage) => {
    if (!invocations.length) return
    for (const invocation of invocations) invocationIds.add(invocation.invocationId)
    try {
      await (deps.recordUsage ?? recordInferenceUsage)(deps.prisma, { attribution: usage,
        invocations: invocations.map(invocation => ({ ...invocation, metadata: {
          ...invocation.metadata, evaluationTrialId: selector.trialId, evaluationBankHash: selector.bankHash,
        } })) })
      const rows = await deps.prisma.tokenLedgerEvent.findMany({ where: {
        organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId,
        userId: admitted.scope.createdByUserId, inferenceInvocationId: { in: invocations.map(row => row.invocationId) },
      }, select: { id: true } })
      for (const row of rows) usageEventIds.add(row.id)
      if (rows.length !== invocations.length) throw new Error('Incomplete usage receipts')
      meteringStatus = 'recorded'
    } catch {
      meteringStatus = 'unknown'
      throw new ToolGroupEvaluationError('EVALUATION_USAGE_UNSETTLED', 'Inference usage could not be confirmed.', 503)
    }
  }
  try {
    // The preset supplies the compiled dialect too: changing only serviceId would retain DeepSeek on Alibaba/Vercel.
    client = (deps.createInference ?? createInferenceService)({ ...deps.config, ...trial.profile, backends: [] })
    const result = await (deps.evaluate ?? evaluateToolGroupTrial)({ selector, executionId: claim.row.id,
      recordEvent: async event => {
        if (event.executionId !== claim.row.id || event.trialId !== selector.trialId) {
          throw new ToolGroupEvaluationError('EVALUATION_JOURNAL_SCOPE', 'The inference journal has a different claim.', 409)
        }
        journal.push(event)
        await writeToolGroupEvaluation(deps.prisma, claim.row, { journal: evaluationJson(journal),
          invocationIds: [...invocationIds], usageEventIds: [...usageEventIds], meteringStatus })
      },
      infer: async request => {
        inferenceCount += 1
        if (inferenceCount > settings.maxTurns
          || inferenceCount * settings.maxOutputTokens > settings.maxTotalOutputTokens
          || request.maxOutputTokens !== settings.maxOutputTokens
          || request.reasoningEffort !== settings.reasoningEffort) {
          throw new ToolGroupEvaluationError('EVALUATION_INFERENCE_BOUND', 'The fixed inference bound was exceeded.', 400)
        }
        const current = await authority(deps, actor, true)
        const currentBudget = await (deps.budget ?? checkBudget)(deps.prisma, actor.tenant, { isHuman: true })
        if (currentBudget.action === 'block') {
          throw new ToolGroupEvaluationError('EVALUATION_BUDGET_BLOCKED', currentBudget.reason, 402)
        }
        const active = client!
        const { effectiveSnapshot } = await active.getCapabilities(trial.profile.modelName)
        adapterCapabilities.push({ model: effectiveSnapshot.model, toolCallingMode: effectiveSnapshot.toolCallingMode,
          supportsStreaming: effectiveSnapshot.supportsStreaming })
        let response
        try {
          const authorized = { ...request, model: trial.profile.modelName, actorContext: actor,
            requestHeaders: current.headers }
          if (active.stream) {
            const stream = active.stream(authorized)
            let next = await stream.next()
            while (!next.done) next = await stream.next()
            response = next.value
          } else response = await active.run(authorized)
        } catch (error) {
          const invocation = (error as { invocation?: LedgerInvocation } | null)?.invocation
          if (invocation) await writeUsage([invocation], current.usage)
          throw error
        }
        await writeUsage(response.invocations, current.usage)
        return response
      },
    })
    const state = meteringStatus === 'unknown' ? 'unknown'
      : ['provider_error', 'model_mismatch', 'provider_output_limit'].includes(result.stop) ? 'failed' : 'completed'
    await writeToolGroupEvaluation(deps.prisma, claim.row, {
      state, result: evaluationJson({ ...result, adapterCapabilities }), finishedAt: new Date(), meteringStatus,
      invocationIds: [...invocationIds], usageEventIds: [...usageEventIds],
      ...(meteringStatus === 'unknown' ? { failureCode: 'EVALUATION_USAGE_UNSETTLED' } : {}),
    })
  } catch (error) {
    // If this write also fails, the existing started claim remains the fence. Never erase or reclaim it.
    await writeToolGroupEvaluation(deps.prisma, claim.row, { state: 'unknown', finishedAt: new Date(),
      failureCode: error instanceof ToolGroupEvaluationError ? error.code : 'EVALUATION_UNSETTLED',
      invocationIds: [...invocationIds], usageEventIds: [...usageEventIds], meteringStatus })
  } finally { client?.close() }
  return toolGroupEvaluationRecord(await readToolGroupEvaluation(deps.prisma, admitted.scope, selector.trialId))
}

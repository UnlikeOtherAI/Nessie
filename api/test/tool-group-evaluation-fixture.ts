import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { ToolGroupEvaluationTrial, ToolGroupEvaluationCampaign, RunBillingOrigin } from '@prisma/client'
import { ModelConfigSchema } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { InferenceRequest, LedgerAttribution, LedgerInvocation, ModelProviderConfig,
  ProviderToolCall, ProviderProtocolCaptureEvent } from '@nessie/runtime'
import { evaluateToolGroupTrial, validateToolGroupTrialSelector, getToolGroupEvaluationManifest } from '@nessie/worker/tool-groups'
import { createToolGroupEvaluationCampaign, runToolGroupEvaluationCampaignTrial } from '../src/services/tool-group-evaluation-campaigns.js'
import { scriptedCampaignExposureContextHash, type ScriptedCampaignExposureAuthority } from '../src/services/tool-group-campaign-exposure.js'
import type { CampaignFundingContext, CampaignPolicyReceipt } from '../src/services/tool-group-campaign-funding-types.js'
import type { ToolGroupEvaluationSelector } from '@nessie/schemas'
import type { ToolGroupEvaluationDeps } from '../src/services/tool-group-evaluation.js'

export const evaluationFixture = () => {
  const organizationId = randomUUID(), teamId = randomUUID(), userId = randomUUID()
  const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(), tokenVersion: 1,
    assuranceCredentialId: randomUUID() }
  const actor = { tenant: { organizationId, teamId }, actor: { actorId: userId, actorType: 'user', roles: ['admin'] },
    actionContext: { requestId: randomUUID(), sessionId: randomUUID(), effectiveUserId: userId,
      uoaIdentity: identity } } as AuthorizedActionContext
  const rows: Array<ToolGroupEvaluationTrial & { campaignId: string; selector: ToolGroupEvaluationSelector }> = []
  const legacyRows: ToolGroupEvaluationTrial[] = []
  const campaigns: ToolGroupEvaluationCampaign[] = []
  const origins: RunBillingOrigin[] = []
  const signed: LedgerAttribution[] = [], usage: LedgerAttribution[] = []
  const persistedInvocations: LedgerInvocation[] = []
  const configs: ModelProviderConfig[] = [], calls: InferenceRequest[] = []
  const usageRows: Array<{ id: string; invocationId: string; attribution: LedgerAttribution; provider: string }> = []
  let revoked = false, available = true, failJournal = false, failUsage = false, closed = 0
  let providerError: Error | null = null
  let toolCalls: ProviderToolCall[] = []
  let protocolEvents: ProviderProtocolCaptureEvent[] = []
  let responseUsage: LedgerInvocation['usage'] = { inputTokens: 80, outputTokens: 3 }
  let partialStream = false
  let failedCapabilities = false
  let beforeAnswer: (() => Promise<void>) | undefined
  const matches = (row: ToolGroupEvaluationTrial, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => row[key as keyof ToolGroupEvaluationTrial] === value)
  const matchesCampaign = (row: ToolGroupEvaluationCampaign, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key === 'AND') return (value as Record<string, unknown>[]).every(part => matchesCampaign(row, part))
      if (key === 'OR') return (value as Record<string, unknown>[]).some(part => matchesCampaign(row, part))
      const actual = row[key as keyof ToolGroupEvaluationCampaign]
      if (value && typeof value === 'object' && !(value instanceof Date)) {
        const order = value as { lt?: string | Date; gt?: string | Date }
        const compare = (boundary: string | Date) => actual instanceof Date && boundary instanceof Date
          ? actual.getTime() - boundary.getTime() : String(actual).localeCompare(String(boundary))
        if (order.lt !== undefined) return compare(order.lt) < 0
        if (order.gt !== undefined) return compare(order.gt) > 0
      }
      return actual instanceof Date && value instanceof Date ? actual.getTime() === value.getTime() : actual === value
    })
  const prisma = {
    refreshToken: { findFirst: async () => revoked ? null : { id: 'live-refresh' } },
    authSession: { findUnique: async () => ({ revokedAt: revoked ? new Date() : null }) },
    team: { findFirst: async ({ where }: { where: { id: string; project: { organizationId: string } } }) =>
      where.id === teamId && where.project.organizationId === organizationId
        ? { externalTeamId: identity.teamId, externalOrgId: identity.organizationId,
          project: { organization: { externalOrgId: identity.organizationId } } } : null },
    fixtureCampaignId: null as string | null,
    $executeRaw: async () => 1,
    $transaction: async (operation: ((tx: unknown) => Promise<unknown>) | Array<Promise<unknown>>) => {
      if (Array.isArray(operation)) return Promise.all(operation)
      const saved = { campaigns: structuredClone(campaigns), origins: structuredClone(origins) }
      try { return await operation(prisma) } catch (error) {
        campaigns.splice(0, campaigns.length, ...saved.campaigns)
        origins.splice(0, origins.length, ...saved.origins)
        throw error
      }
    },
    runBillingOrigin: {
      findUnique: async ({ where }: { where: { runId: string } }) =>
        origins.find(row => row.runId === where.runId) ?? null,
      createMany: async ({ data }: { data: RunBillingOrigin[] }) => {
        if (origins.some(row => row.runId === data[0]!.runId)) return { count: 0 }
        origins.push(data[0]!)
        return { count: 1 }
      },
    },
    toolGroupEvaluationCampaign: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => campaigns.find(row =>
        Object.entries(where).every(([key, value]) => row[key as keyof ToolGroupEvaluationCampaign] === value)) ?? null,
      updateMany: async ({ where, data }: {
        where: Record<string, unknown>; data: Partial<ToolGroupEvaluationCampaign>
      }) => {
        const row = campaigns.find(candidate => matchesCampaign(candidate, where))
        if (!row) return { count: 0 }
        Object.assign(row, data)
        return { count: 1 }
      },
      count: async ({ where }: { where: Record<string, unknown> }) =>
        campaigns.filter(row => matchesCampaign(row, where)).length,
      findMany: async ({ where, orderBy, take }: { where: Record<string, unknown>;
        orderBy: Array<Record<string, string>>; take: number }) => campaigns.filter(row => matchesCampaign(row, where))
        .sort((left, right) => {
          const byDate = left.createdAt.getTime() - right.createdAt.getTime()
          const compared = byDate || left.id.localeCompare(right.id)
          return orderBy[0]!.createdAt === 'asc' ? compared : -compared
        }).slice(0, take),
      create: async ({ data }: { data: Omit<ToolGroupEvaluationCampaign,
        'id' | 'createdAt' | 'fundingState' | 'fundingReceipt' | 'fundingFailureCode' | 'fundingPreparationId'> }) => {
        assert.deepEqual(Object.keys(data).sort(), ['organizationId', 'teamId', 'createdByUserId', 'suiteId',
          'bankHash', 'manifest', 'lineage', 'plannedSelectors', 'sourceRevision', 'creditBudgetIntent'].sort())
        const row = { fundingState: 'held', fundingReceipt: null, fundingFailureCode: null,
          fundingPreparationId: null, ...data, id: randomUUID(), createdAt: new Date() }
        campaigns.push(row)
        return row
      },
    },
    toolGroupEvaluationTrial: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        legacyRows.find(row => matches(row, where)) ?? null,
    },
    toolGroupEvaluationAttempt: {
      createMany: async ({ data, skipDuplicates }: { data: Array<{ organizationId: string; teamId: string;
        createdByUserId: string; campaignId: string; trialId: string; selector: ToolGroupEvaluationSelector;
        sourceRevision: string | null }>; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true)
        const input = data[0]!
        assert.deepEqual(Object.keys(input).sort(), ['organizationId', 'teamId', 'createdByUserId',
          'campaignId', 'trialId', 'selector', 'sourceRevision'].sort())
        if (rows.some(row => row.campaignId === input.campaignId && row.trialId === input.trialId)) return { count: 0 }
        rows.push({ id: randomUUID(), state: 'started', journal: [], result: null, failureCode: null,
          meteringStatus: 'not_recorded', invocationIds: [], usageEventIds: [],
          startedAt: new Date(), finishedAt: null, ...input.selector, ...input })
        return { count: 1 }
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find(row => matches(row, where)) ?? null,
      updateMany: async ({ where, data }: {
        where: Record<string, unknown>; data: Partial<ToolGroupEvaluationTrial>
      }) => {
        if (failJournal && data.journal) throw new Error('Fixture journal write failed')
        const row = rows.find(candidate => matches(candidate, where))
        if (!row) return { count: 0 }
        Object.assign(row, data)
        return { count: 1 }
      },
    },
    tokenLedgerEvent: { findMany: async ({ where }: { where: {
      organizationId: string; teamId: string; userId: string; provider: string; inferenceInvocationId: { in: string[] }
    } }) => usageRows.filter(row => where.inferenceInvocationId.in.includes(row.invocationId)
      && row.attribution.organizationId === where.organizationId && row.attribution.teamId === where.teamId
      && row.attribution.userId === where.userId && row.provider === where.provider).map(({ id }) => ({ id })) },
  }
  const deps: ToolGroupEvaluationDeps = {
    prisma: prisma as never,
    config: ModelConfigSchema.parse({ provider: 'deepseek', modelName: 'deployment-default',
      baseUrl: `${(process.env.LEDGER_PUBLIC_URL ?? 'https://ledger.unlikeotherai.com').replace(/\/$/, '')}/v1/deepseek`,
      apiKey: 'fixture-key', backends: ['https://unused.example'] }),
    sourceRevision: '584a5d1a68e7011949a5d0dcb15c031ab8a48c93',
    prepareCampaignFunding: async context => fixtureCampaignPolicyReceipt(context),
    assertCampaignSpendReady: async context => fixtureCampaignPolicyReceipt(context),
    campaignBudgetClient: { register: async () => {},
      list: async () => { throw new Error('Fixture canonical authority unavailable') },
      put: async () => { throw new Error('Fixture must not write a live policy') } },
    suites: () => {
      const manifest = getToolGroupEvaluationManifest()
      const { bankHash, caseBankHash, catalogueHash, protocol, settings, models } = manifest
      return [{ manifest: { suiteId: 'core-v1', bankHash, caseBankHash, catalogueHash, protocol, settings, models,
        rubricVersion: 'fixture-rubric-v1', rubricHash: 'b'.repeat(64),
        trials: manifest.trials.map(({ bankHash: hash, caseId, variantId, modelPreset, repeat, trialId }) =>
          ({ bankHash: hash, caseId, variantId, modelPreset, repeat, trialId })) },
      validate: validateToolGroupTrialSelector, evaluate: evaluateToolGroupTrial }]
    },
    ledgerIdentity: { requestHeaders: async (attribution: LedgerAttribution, options: unknown) => {
      assert.deepEqual(options, { requireUoaIdentity: true })
      signed.push(attribution)
      return { 'x-fixture-signed': 'yes' }
    } } as never,
    authorize: async () => available
      ? { status: 'allowed', role: 'admin', externalTeamIds: [identity.teamId] } : { status: 'unavailable' },
    budget: async () => ({ action: 'allow' }),
    validateModel: async (_prisma, input) => {
      assert.equal(input.teamId, teamId)
      assert.equal(input.actingUserId, userId)
      return { modelSubscriptionId: null }
    },
    recordUsage: async (_prisma, input) => {
      if (failUsage) throw new Error('Fixture usage write failed')
      usage.push(input.attribution)
      persistedInvocations.push(...input.invocations)
      for (const invocation of input.invocations) usageRows.push({ id: randomUUID(), provider: invocation.provider,
        invocationId: invocation.invocationId, attribution: input.attribution })
    },
    createInference: config => {
      configs.push(config)
      return { getCapabilities: async (model: string) => {
        if (failedCapabilities) throw new Error('Fixture capability resolution failed')
        return { effectiveSnapshot: { model, provider: config.provider, toolCallingMode: 'native', supportsStreaming: true } }
      },
      run: async () => { throw new Error('Fixture must use its streaming transport once') },
      stream: async function* (request: InferenceRequest) {
        assert.equal(rows.length, 1, 'claim exists before provider transport')
        assert.equal((rows[0]!.journal as Array<{ type: string }>).at(-1)!.type, 'dispatch_started')
        calls.push(request)
        for (const event of protocolEvents) request.providerProtocolCapture?.onEvent(event)
        await beforeAnswer?.()
        if (partialStream) yield { type: 'text_delta', text: 'partial fixture response' }
        if (providerError) throw providerError
        const invocation: LedgerInvocation = { invocationId: randomUUID(), requestId: request.requestId!,
          provider: config.provider, model: config.modelName!, operationType: 'chat',
          usage: responseUsage, latencyMs: 1 }
        return { model: config.modelName!, provider: config.provider, requestId: request.requestId!,
          outputText: 'Synthetic final answer.', toolCalls, invocations: [invocation] }
      }, close: () => { closed += 1 } } as never
    },
  }
  deps.scriptedCampaignExposureAuthority = fixtureScriptedCampaignExposureAuthority(deps.createInference!, deps.campaignBudgetClient!)
  const selector = (preset = 'qwen3.8-27b') => {
    const trial = getToolGroupEvaluationManifest().trials.find(row => row.modelPreset === preset)!
    const { bankHash, caseId, variantId, modelPreset, repeat, trialId } = trial
    return { bankHash, caseId, variantId, modelPreset, repeat, trialId }
  }
  return { deps, actor, rows, legacyRows, campaigns, origins, signed, usage, persistedInvocations,
    configs, calls, selector,
    revoke: () => { revoked = true }, unavailable: () => { available = false },
    failJournal: () => { failJournal = true }, failUsage: () => { failUsage = true },
    providerError: (error: Error) => { providerError = error },
    toolCalls: (value: ProviderToolCall[]) => { toolCalls = value },
    protocolEvents: (value: ProviderProtocolCaptureEvent[]) => { protocolEvents = value },
    responseUsage: (value: LedgerInvocation['usage']) => { responseUsage = value },
    partialStream: () => { partialStream = true },
    failCapabilities: () => { failedCapabilities = true },
    beforeAnswer: (callback: () => Promise<void>) => { beforeAnswer = callback },
    get closed() { return closed },
  }
}

/** A fixture exercises the production campaign admission path, with one explicit plan per fixture. */
export const runFixtureToolGroupEvaluation = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, selector: ToolGroupEvaluationSelector) => {
  validateToolGroupTrialSelector(selector)
  const fixture = deps.prisma as unknown as { fixtureCampaignId: string | null }
  if (!fixture.fixtureCampaignId) {
    const campaign = await createToolGroupEvaluationCampaign(deps, actor, {
      suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [selector.trialId],
      creditBudgetIntent: { limitCredits: '100' },
    })
    fixture.fixtureCampaignId = campaign.campaignId
  }
  return runToolGroupEvaluationCampaignTrial(deps, actor, fixture.fixtureCampaignId, { trialId: selector.trialId })
}


export const fixtureCampaignPolicyReceipt = (context: CampaignFundingContext): CampaignPolicyReceipt => ({
  product: 'nessie', organizationId: context.origin.uoaOrgId, teamId: context.origin.uoaTeamId,
  runId: context.campaign.id, bornAt: context.campaign.createdAt.toISOString(),
  ownerSubject: context.origin.ownerSubject, budgetRunId: context.root.runId,
  rootBornAt: context.root.admittedAt.toISOString(), rootOwnerSubject: context.root.ownerSubject,
  limitCredits: (context.campaign.creditBudgetIntent as { limitCredits: string }).limitCredits,
  policyId: `cbp_${context.campaign.id}`, policyVersion: 1,
  rootLimitCredits: (context.rootCampaign.creditBudgetIntent as { limitCredits: string }).limitCredits,
  rootPolicyId: `cbp_${context.root.runId}`, rootPolicyVersion: 1,
})


/** Positive exposure decisions exist only in SCRIPTED fixtures paired with their synthetic inference adapter. */
export const fixtureScriptedCampaignExposureAuthority = (
  inference: NonNullable<ToolGroupEvaluationDeps['createInference']>,
  budgetClient: NonNullable<ToolGroupEvaluationDeps['campaignBudgetClient']>,
): ScriptedCampaignExposureAuthority => ({ kind: 'SCRIPTED', inference, budgetClient,
  check: async context => ({ kind: 'SCRIPTED', fundingScope: 'SCRIPTED', requiredAtomicFence: 'SCRIPTED',
    outcome: 'complete', contextHash: scriptedCampaignExposureContextHash(context) }),
})

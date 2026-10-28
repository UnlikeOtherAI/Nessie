import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { ToolGroupEvaluationTrial } from '@prisma/client'
import { ModelConfigSchema } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { InferenceRequest, LedgerAttribution, LedgerInvocation, ModelProviderConfig,
  ProviderToolCall } from '@nessie/runtime'
import { getToolGroupEvaluationManifest } from '@nessie/worker/tool-groups'
import type { ToolGroupEvaluationDeps } from '../src/services/tool-group-evaluation.js'

export const evaluationFixture = () => {
  const organizationId = randomUUID(), teamId = randomUUID(), userId = randomUUID()
  const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(), tokenVersion: 1,
    assuranceCredentialId: randomUUID() }
  const actor = { tenant: { organizationId, teamId }, actor: { actorId: userId, actorType: 'user', roles: ['admin'] },
    actionContext: { requestId: randomUUID(), sessionId: randomUUID(), effectiveUserId: userId,
      uoaIdentity: identity } } as AuthorizedActionContext
  const rows: ToolGroupEvaluationTrial[] = []
  const signed: LedgerAttribution[] = [], usage: LedgerAttribution[] = []
  const persistedInvocations: LedgerInvocation[] = []
  const configs: ModelProviderConfig[] = [], calls: InferenceRequest[] = []
  const usageRows: Array<{ id: string; invocationId: string; attribution: LedgerAttribution; provider: string }> = []
  let revoked = false, available = true, failJournal = false, failUsage = false, closed = 0
  let providerError: Error | null = null
  let toolCalls: ProviderToolCall[] = []
  let responseUsage: LedgerInvocation['usage'] = { inputTokens: 80, outputTokens: 3 }
  let partialStream = false
  let failedCapabilities = false
  let beforeAnswer: (() => Promise<void>) | undefined
  const matches = (row: ToolGroupEvaluationTrial, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => row[key as keyof ToolGroupEvaluationTrial] === value)
  const prisma = {
    refreshToken: { findFirst: async () => revoked ? null : { id: 'live-refresh' } },
    authSession: { findUnique: async () => ({ revokedAt: revoked ? new Date() : null }) },
    team: { findFirst: async ({ where }: { where: { id: string; project: { organizationId: string } } }) =>
      where.id === teamId && where.project.organizationId === organizationId
        ? { externalTeamId: identity.teamId, externalOrgId: identity.organizationId,
          project: { organization: { externalOrgId: identity.organizationId } } } : null },
    toolGroupEvaluationTrial: {
      createMany: async ({ data, skipDuplicates }: { data: Array<Pick<ToolGroupEvaluationTrial,
        'organizationId' | 'teamId' | 'createdByUserId' | 'trialId' | 'bankHash' | 'caseId' | 'variantId'
        | 'modelPreset' | 'repeat' | 'sourceRevision'>>; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true)
        const input = data[0]!
        assert.deepEqual(Object.keys(input).sort(), ['organizationId', 'teamId', 'createdByUserId',
          'trialId', 'bankHash', 'caseId', 'variantId', 'modelPreset', 'repeat', 'sourceRevision'].sort(),
        'claim persistence must not copy the session, UOA identity or profile')
        if (rows.some(row => row.organizationId === input.organizationId && row.teamId === input.teamId
          && row.trialId === input.trialId)) return { count: 0 }
        rows.push({ id: randomUUID(), state: 'started', journal: [], result: null, failureCode: null,
          sourceRevision: null, meteringStatus: 'not_recorded', invocationIds: [], usageEventIds: [],
          startedAt: new Date(), finishedAt: null, ...input })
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
    sourceRevision: 'fixture-compiled-revision',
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
        assert.equal((rows[0]!.journal as Array<{ type: string }>).at(-1)!.type, 'inference_started')
        calls.push(request)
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
  const selector = (preset = 'qwen3.8-27b') => {
    const trial = getToolGroupEvaluationManifest().trials.find(row => row.modelPreset === preset)!
    const { bankHash, caseId, variantId, modelPreset, repeat, trialId } = trial
    return { bankHash, caseId, variantId, modelPreset, repeat, trialId }
  }
  return { deps, actor, rows, signed, usage, persistedInvocations, configs, calls, selector,
    revoke: () => { revoked = true }, unavailable: () => { available = false },
    failJournal: () => { failJournal = true }, failUsage: () => { failUsage = true },
    providerError: (error: Error) => { providerError = error },
    toolCalls: (value: ProviderToolCall[]) => { toolCalls = value },
    responseUsage: (value: LedgerInvocation['usage']) => { responseUsage = value },
    partialStream: () => { partialStream = true },
    failCapabilities: () => { failedCapabilities = true },
    beforeAnswer: (callback: () => Promise<void>) => { beforeAnswer = callback },
    get closed() { return closed },
  }
}

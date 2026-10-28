import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ModelConfigSchema } from '@nessie/config'
import type { AuthorizedActionContext, ToolGroupEvaluationSelector } from '@nessie/schemas'
import type { InferenceRequest, LedgerAttribution, LedgerInvocation } from '@nessie/runtime'
import { evaluateToolGroupTrial, getToolGroupEvaluationManifest,
  validateToolGroupTrialSelector } from '@nessie/worker/tool-groups'
import type { ToolGroupEvaluationDeps } from '../../src/services/tool-group-evaluation.js'
import type { CampaignFundingContext } from '../../src/services/tool-group-campaign-funding-types.js'
import { fixtureCampaignPolicyReceipt,
  fixtureScriptedCampaignExposureAuthority } from '../tool-group-evaluation-fixture.js'

export const recoveryCreditBudgetIntent = { limitCredits: '100' }

/** Positive recovery paths use only the explicitly paired SCRIPTED authority. */
const scriptedRecoveryDeps = (deps: ToolGroupEvaluationDeps): ToolGroupEvaluationDeps => {
  const budgetClient: NonNullable<ToolGroupEvaluationDeps['campaignBudgetClient']> = {
    register: async () => {},
    list: async () => { throw new Error('SCRIPTED recovery fixture has no canonical policy inventory') },
    put: async () => { throw new Error('SCRIPTED recovery fixture must not write a live policy') },
  }
  return { ...deps, campaignBudgetClient: budgetClient,
    scriptedCampaignExposureAuthority: fixtureScriptedCampaignExposureAuthority(deps.createInference!, budgetClient) }
}

export const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

export const within = async <T>(promise: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Recovery fixture barrier exceeded 10 seconds')), 10_000)
    })])
  } finally { clearTimeout(timer) }
}

export const overlapBarrier = (participants: number) => {
  const ready = deferred()
  let arrivals = 0
  return { get arrivals() { return arrivals }, wait: async () => {
    arrivals += 1
    if (arrivals === participants) ready.resolve()
    await within(ready.promise)
  } }
}

export type RecoveryBoundary = 'claim' | 'inference_admitted' | 'dispatch_started'
  | 'usage_recorded' | 'usage_unknown' | 'terminal'
type ClientHooks = {
  beforeClaim?: () => Promise<void>
  dropAcknowledgment?: RecoveryBoundary
  pause?: { boundary: RecoveryBoundary; entered: () => void; release: Promise<void> }
}

/** Observe real committed Prisma operations; never manufacture a query result. */
export const observedRecoveryClient = (client: PrismaClient, hooks: ClientHooks) => {
  let dropped = false
  const after = async (boundary: RecoveryBoundary) => {
    if (hooks.pause?.boundary === boundary) {
      hooks.pause.entered()
      await hooks.pause.release
    }
    if (!dropped && hooks.dropAcknowledgment === boundary) {
      dropped = true
      throw new Error(`Synthetic lost ${boundary} acknowledgment`)
    }
  }
  const prisma = client.$extends({ query: { toolGroupEvaluationAttempt: {
    async createMany({ args, query }) {
      await hooks.beforeClaim?.()
      const result = await query(args)
      if (result.count === 1) await after('claim')
      return result
    },
    async updateMany({ args, query }) {
      const result = await query(args)
      if (result.count === 1) {
        if (args.data.state && args.data.state !== 'started') await after('terminal')
        const journal = args.data.journal
        const last = Array.isArray(journal) ? journal.at(-1) : null
        const type = last && typeof last === 'object' && 'type' in last ? last.type : null
        if (type === 'inference_admitted' || type === 'dispatch_started'
          || type === 'usage_recorded' || type === 'usage_unknown') await after(type)
      }
      return result
    },
  } } }) as unknown as PrismaClient
  return { prisma, get dropped() { return dropped } }
}

export const recoveryFixture = async (t: TestContext) => {
  const first = new PrismaClient(), second = new PrismaClient()
  const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(), tokenVersion: 1,
    assuranceCredentialId: randomUUID() }
  const organization = await first.organization.create({ data: { externalOrgId: identity.organizationId } })
  const project = await first.project.create({ data: {
    organizationId: organization.id, name: 'Evaluation recovery fixture',
  } })
  const team = await first.team.create({ data: { projectId: project.id,
    externalOrgId: identity.organizationId, externalTeamId: identity.teamId } })
  const user = await first.user.create({ data: { uoaSub: identity.subject } })
  const users = [user.id]
  const allowedTeams = new Set([identity.teamId])
  const sessionId = randomUUID()
  await first.authSession.create({ data: { id: sessionId, userId: user.id } })
  await first.refreshToken.create({ data: { userId: user.id, familyId: randomUUID(), sessionId,
    providerId: 'uoa', providerType: 'uoa', tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) } })
  t.after(async () => {
    try {
      await first.organization.delete({ where: { id: organization.id } })
      await first.user.deleteMany({ where: { id: { in: users } } })
    } finally { await Promise.all([first.$disconnect(), second.$disconnect()]) }
  })
  const actor = { tenant: { organizationId: organization.id, teamId: team.id },
    actor: { actorId: user.id, actorType: 'user', roles: ['admin'] },
    actionContext: { requestId: randomUUID(), sessionId, effectiveUserId: user.id,
      uoaIdentity: identity } } as AuthorizedActionContext
  const scope = { organizationId: organization.id, teamId: team.id, createdByUserId: user.id }
  const calls: InferenceRequest[] = [], signed: LedgerAttribution[] = []
  const invocations: LedgerInvocation[] = []
  const fundingContexts: CampaignFundingContext[] = []
  const manifest = getToolGroupEvaluationManifest()
  const selectors: ToolGroupEvaluationSelector[] = manifest.trials.map(({
    bankHash, caseId, variantId, modelPreset, repeat, trialId,
  }) => ({ bankHash, caseId, variantId, modelPreset, repeat, trialId }))
  const selector = selectors.find(row => row.modelPreset === 'qwen3.8-27b')!
  const control = {
    beforeAnswer: undefined as (() => Promise<void>) | undefined,
    providerResponseLost: false,
    usage: { inputTokens: 80, outputTokens: 3 } as LedgerInvocation['usage'],
    prepareFunding: async (context: CampaignFundingContext) => { assert.equal(context.stage, 'prepare') },
    spendReady: async (context: CampaignFundingContext) => { assert.ok(['attempt', 'turn'].includes(context.stage)) },
  }
  const deps = (prisma: PrismaClient): ToolGroupEvaluationDeps => scriptedRecoveryDeps({
    prisma,
    config: ModelConfigSchema.parse({ provider: 'deepseek', modelName: 'deployment-default',
      baseUrl: `${(process.env.LEDGER_PUBLIC_URL ?? 'https://ledger.unlikeotherai.com').replace(/\/$/, '')}/v1/deepseek`,
      apiKey: 'synthetic-recovery-fixture-key' }),
    sourceRevision: '584a5d1a68e7011949a5d0dcb15c031ab8a48c93',
    suites: () => [{ manifest: { suiteId: 'core-v1', bankHash: manifest.bankHash,
      caseBankHash: manifest.caseBankHash, catalogueHash: manifest.catalogueHash,
      protocol: manifest.protocol, settings: manifest.settings, models: manifest.models,
      rubricVersion: 'recovery-fixture-rubric-v1', rubricHash: 'b'.repeat(64), trials: selectors },
    validate: validateToolGroupTrialSelector, evaluate: evaluateToolGroupTrial }],
    ledgerIdentity: { requestHeaders: async (attribution: LedgerAttribution, options: unknown) => {
      assert.deepEqual(options, { requireUoaIdentity: true })
      signed.push(attribution)
      return { 'x-synthetic-recovery-admission': 'yes' }
    } } as never,
    authorize: async () => ({ status: 'allowed', role: 'admin', externalTeamIds: [...allowedTeams] }),
    budget: async () => ({ action: 'allow' }),
    validateModel: async (_prisma, input) => {
      assert.equal(input.teamId, team.id)
      assert.equal(input.actingUserId, user.id)
      return { modelSubscriptionId: null }
    },
    prepareCampaignFunding: async context => {
      fundingContexts.push(context)
      await control.prepareFunding(context)
      return fixtureCampaignPolicyReceipt(context)
    },
    assertCampaignSpendReady: async context => {
      fundingContexts.push(context)
      await control.spendReady(context)
      return fixtureCampaignPolicyReceipt(context)
    },
    createInference: config => ({
      getCapabilities: async (model: string) => ({ effectiveSnapshot: { model, provider: config.provider,
        toolCallingMode: 'native', supportsStreaming: true } }),
      run: async () => { throw new Error('Recovery fixture expects one streaming dispatch') },
      stream: async function* (request: InferenceRequest) {
        const saved = await prisma.toolGroupEvaluationAttempt.findFirstOrThrow({ where: scope })
        assert.equal((saved.journal as Array<{ type: string }>).at(-1)?.type, 'dispatch_started')
        calls.push(request)
        await control.beforeAnswer?.()
        if (control.providerResponseLost) throw new Error('Synthetic provider response lost after dispatch')
        const invocation: LedgerInvocation = { invocationId: randomUUID(), requestId: request.requestId!,
          provider: config.provider, model: config.modelName!, operationType: 'chat',
          usage: control.usage, latencyMs: 1 }
        invocations.push(invocation)
        return { model: config.modelName!, provider: config.provider, requestId: request.requestId!,
          outputText: 'Synthetic recovery fixture answer.', toolCalls: [], invocations: [invocation] }
      },
      close: () => {},
    }) as never,
  })
  const additionalActor = async (kind: 'creator' | 'team') => {
    const other = structuredClone(actor)
    if (kind === 'creator') {
      const subject = randomUUID()
      const person = await first.user.create({ data: { uoaSub: subject } })
      users.push(person.id)
      const session = randomUUID()
      await first.authSession.create({ data: { id: session, userId: person.id } })
      await first.refreshToken.create({ data: { userId: person.id, familyId: randomUUID(), sessionId: session,
        providerId: 'uoa', providerType: 'uoa', tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 3_600_000) } })
      other.actor.actorId = person.id
      other.actionContext.effectiveUserId = person.id
      other.actionContext.sessionId = session
      other.actionContext.uoaIdentity!.subject = subject
    } else {
      const externalTeamId = randomUUID()
      const sibling = await first.team.create({ data: { projectId: project.id,
        externalOrgId: identity.organizationId, externalTeamId } })
      allowedTeams.add(externalTeamId)
      other.tenant.teamId = sibling.id
      other.actionContext.uoaIdentity!.teamId = externalTeamId
    }
    return other
  }
  return { first, second, actor, scope, selector, selectors, deps, control,
    calls, signed, invocations, fundingContexts, additionalActor }
}

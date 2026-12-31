/** Opt-in provider selection evaluation. No application, connector or executor handler is dispatched. */
import { parseArgs } from 'node:util'
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createInferenceService, type ModelProviderConfig } from '@nessie/runtime'
import { CASES } from '../../src/evaluation/tool-groups/cases.js'
import { discoveryInventory } from '../../src/evaluation/tool-groups/catalog.js'
import { probeGroup } from '../../src/evaluation/tool-groups/probe.js'
import { getToolGroupFixtureSetup } from '../../src/evaluation/tool-groups/fixture-setup.js'

const { values } = parseArgs({ options: {
  run: { type: 'boolean', default: false }, model: { type: 'string' }, case: { type: 'string' },
  provider: { type: 'string' }, service: { type: 'string' },
  language: { type: 'string' }, variant: { type: 'string' }, limit: { type: 'string', default: '1' },
  repeats: { type: 'string', default: '2' }, withheld: { type: 'boolean', default: false },
  output: { type: 'string' },
} })
const profiles: Record<string, ModelProviderConfig> = {
  'deepseek-flash': { provider: 'deepseek', serviceId: 'deepseek', modelName: 'deepseek-flash' },
  'qwen3.8-27b': { provider: 'openai-compatible', serviceId: 'alibaba', modelName: 'qwen3.8-27b' },
  'anthropic/claude-haiku-5.5': { provider: 'openai-compatible', serviceId: 'vercel',
    modelName: 'anthropic/claude-haiku-5.5' },
}
const positiveInteger = (value: string): number => {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Limits and repeats must be positive integers.')
  return number
}
const repeats = positiveInteger(values.repeats)
if (repeats > 2) throw new Error('This matched evaluation supports at most two fresh repeats.')
const limit = positiveInteger(values.limit)
const inventory = discoveryInventory()
const fixtureSetup = getToolGroupFixtureSetup()
const scenarios = CASES.filter(scenario => !values.case || scenario.id === values.case)
const plan = scenarios.flatMap(scenario => scenario.variants.filter(variant =>
  (!values.language || variant.language === values.language) && (!values.variant || variant.id === values.variant))
  .flatMap(variant => Array.from({ length: repeats }, (_, repeat) => ({ scenario, variant, repeat: repeat + 1 }))))
if (!plan.length) throw new Error('No cases match the exact case/language/variant filters.')
const providers = ['openai', 'openai-compatible', 'deepseek', 'kimi']
if (values.provider && (!providers.includes(values.provider) || !values.model)) {
  throw new Error('An explicit API provider requires an exact model ID and a supported provider dialect.')
}
if (values.service && !values.provider) throw new Error('A custom service requires an explicit provider and model.')
if (values.model && !values.provider && !Object.hasOwn(profiles, values.model)) {
  throw new Error('Choose an exact preset model ID, or supply an explicit provider/model pair.')
}
const config: ModelProviderConfig | undefined = values.provider
  ? { provider: values.provider as ModelProviderConfig['provider'], modelName: values.model,
    serviceId: values.service ?? values.provider }
  : values.model ? profiles[values.model] : undefined
const resolveSourceRevision = (requireRevision: boolean): string => {
  const fromEnv = process.env['NESSIE_SOURCE_REVISION']?.trim()
  if (fromEnv) return fromEnv
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch (error) {
    if (requireRevision) throw error
    return 'unavailable'
  }
}

const sourceRevision = resolveSourceRevision(values.run)
const caseBankFingerprint = createHash('sha256').update(JSON.stringify(CASES)).digest('hex')
if (!values.run) {
  console.log(JSON.stringify({ mode: 'PLAN_ONLY', sourceRevision, caseBankFingerprint, fixtureSetup, inventory,
    modelIds: Object.keys(profiles), configuredModel: config?.modelName, configuredService: config?.serviceId,
    matchingTrialsPerModel: plan.length,
    selectedTrials: plan.slice(0, limit).map(({ scenario, variant, repeat }) => ({
      caseId: scenario.id, capabilityId: scenario.capabilityId, variantId: variant.id,
      language: variant.language, phrasing: variant.phrasing, prompt: variant.prompt, repeat })),
    remainingTrials: Math.max(0, plan.length - limit),
    taskExecution: 'NOT_RUN', liveFullSend: 'NOT_RUN' }))
} else {
  if (!config) throw new Error('--run requires an explicit exact --model; there is no default or fallback.')
  const baseUrl = process.env['TOOL_GROUP_EVAL_BASE_URL']
  const apiKey = process.env['TOOL_GROUP_EVAL_API_KEY']
  if (!baseUrl || !apiKey || !values.output) {
    throw new Error('--run requires TOOL_GROUP_EVAL_BASE_URL, TOOL_GROUP_EVAL_API_KEY and --output.')
  }
  let url: URL
  try { url = new URL(baseUrl) } catch { throw new Error('Invalid provider endpoint URL.') }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash
    || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('Use an HTTPS provider endpoint or loopback HTTP endpoint without URL credentials/query/fragment.')
  }
  const output = resolve(values.output)
  await mkdir(dirname(output), { recursive: true })
  const service = createInferenceService({ ...config, baseUrl, apiKey })
  try {
    for (const { scenario, variant, repeat } of plan.slice(0, limit)) {
      let adapterCapabilities: { model: string; toolCallingMode: string; supportsStreaming: boolean } | null = null
      const result = await probeGroup({ scenario, variant, expectedModel: config.modelName,
        infer: async request => {
          const { effectiveSnapshot } = await service.getCapabilities(config.modelName)
          adapterCapabilities = { model: effectiveSnapshot.model, toolCallingMode: effectiveSnapshot.toolCallingMode,
            supportsStreaming: effectiveSnapshot.supportsStreaming }
          if (!service.stream) return service.run(request)
          const stream = service.stream(request)
          let next = await stream.next()
          while (!next.done) next = await stream.next()
          return next.value
        }, withheld: values.withheld })
      const modelMismatch = result.stop === 'model_mismatch'
      const record = { mode: 'SYNTHETIC_MODEL_SELECTION', sourceRevision, caseBankFingerprint,
        catalogueFingerprint: inventory.fingerprint, repeat, configuredService: config.serviceId,
        configuredModel: config.modelName, ...result,
        requestedSettings: { reasoningEffort: 'medium', maxOutputTokens: 2048, maxTurns: 8 },
        enforcedProviderSettings: 'UNKNOWN', skillBodies: 'NONE',
        adapterCapabilities, providerWireExposure: 'NOT_CAPTURED',
        invocations: result.invocations.map(invocation => ({ invocationId: invocation.invocationId,
          requestId: invocation.requestId, provider: invocation.provider, model: invocation.model,
          usage: invocation.usage, latencyMs: invocation.latencyMs, finishReason: invocation.finishReason,
          providerReportedCost: invocation.providerReportedCost })), modelMismatch,
        providerTransport: service.stream ? 'canonical-stream' : 'canonical-run',
        liveFullSend: 'NOT_RUN', fullWorkerLoop: 'NOT_RUN', taskExecution: 'NOT_RUN' }
      await appendFile(output, `${JSON.stringify(record)}\n`, { mode: 0o600 })
      console.log(JSON.stringify({ caseId: scenario.id, variantId: variant.id, repeat,
        stop: result.stop, targetOperationSelected: result.targetOperationSelected,
        scopeReview: result.scopeReview, modelMismatch }))
      if (result.providerFailure || modelMismatch) break
    }
  } finally { service.close() }
}

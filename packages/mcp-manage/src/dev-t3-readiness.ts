import { keyedDigest, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { DevT3Selection } from '@nessie/schemas'
import type { DevT3Client } from './dev-t3-client.js'

type Capabilities = Awaited<ReturnType<DevT3Client['capabilities']>>
type Provider = NonNullable<Capabilities['providers'][number]>
type Model = NonNullable<Provider['models'][number]>
type Project = Awaited<ReturnType<DevT3Client['projectRead']>>
type Launch = { provider: string | null; model: string | null; count: number; latestAt: Date | null }
type Scope = { organizationId: string; teamId: string; environmentId: string; encryption: EncryptionKeyRingInput }

export const devT3ChoiceId = ({ encryption, organizationId, teamId, environmentId }: Scope, instanceId: string) =>
  keyedDigest(encryption, 'dev.t3-choice', JSON.stringify([organizationId, teamId, environmentId, instanceId]))

const effortKeys = new Set(['effort', 'reasoningEffort', 'thought_level', 'reasoning'])
const noAdapter = 'No V2 provider adapter is registered.'

// Exact protocol constants only. Diagnostic text can contain arbitrary account details.
function providerStatus({ constraints, canRunChildTask }: Provider) {
  if (constraints.includes('Provider instance is disabled.')) return 'disabled'
  if (constraints.includes('Provider executable is not installed.')) return 'not_installed'
  if (constraints.includes('Provider is not authenticated.')) return 'unauthenticated'
  if (constraints.includes('Provider status is error.') || constraints.includes('Provider driver is unavailable.')) {
    return 'provider_error'
  }
  if (constraints.length) return constraints.every(item => item === noAdapter) ? 'no_adapter' : 'unknown'
  return canRunChildTask ? 'no_reported_constraint' : 'unknown'
}

function effortOf(model: Model) {
  const options = model.options ?? []
  const known = options.filter(option => option && effortKeys.has(option.id))
  const option = known.length === 1 ? known[0] : undefined
  const valid = option?.values.filter((value): value is string => typeof value === 'string' && value.length <= 64) ?? []
  const efforts = [...new Set(valid)].slice(0, 16)
  const defaultEffort = typeof option?.default === 'string' && efforts.includes(option.default) ? option.default : null
  const omittedOptions = options.length - (option ? 1 : 0)
  return { effortOptionId: option?.id ?? null, efforts, defaultEffort,
    omittedEfforts: (option?.values.length ?? 0) - efforts.length,
    ...(omittedOptions ? { omittedOptions, otherControls: 'unknown' as const } : {}) }
}

function projectDecision(scope: Scope, project: Project) {
  const selection = project.defaultModelSelection
  if (!selection) return null
  const options = selection.options?.filter(option => effortKeys.has(option.id)) ?? []
  const effort = options.length === 1 ? options[0] : undefined
  return { t3ProjectId: project.id, choiceId: devT3ChoiceId(scope, selection.instanceId),
    model: selection.model, effortOptionId: effort?.id ?? null,
    effort: typeof effort?.value === 'string' && effort.value.length <= 64 ? effort.value : null }
}

function unique<T>(items: (T | null)[], id: (item: T) => string) {
  const seen = new Set<string>()
  const ambiguous = new Set<string>()
  for (const item of items) {
    if (!item) continue
    const key = id(item)
    if (seen.has(key)) ambiguous.add(key)
    seen.add(key)
  }
  return items.filter((item): item is T => !!item && id(item).length <= 200 && !ambiguous.has(id(item)))
}

function recordedLaunches(history: Launch[], instanceId: string, modelId: string) {
  // dev_thread_start persists the configured pair, clipped at these lengths.
  const provider = instanceId.slice(0, 60)
  const model = modelId.slice(0, 120)
  if (instanceId !== provider || modelId !== model) return 'ambiguous' as const
  const row = history.find(item => item.provider === provider && item.model === model)
  return { count: row?.count ?? 0, latestAt: row?.latestAt?.toISOString() ?? null }
}

export function devT3Readiness(scope: Scope, capabilities: Capabilities, observedAt: Date,
  history: Launch[], announced: string[] = [], project?: Project | 'unknown') {
  const providers = unique(capabilities.providers, item => item.providerInstanceId)
  const choices = providers.slice(0, 32).map(provider => {
    const choiceId = devT3ChoiceId(scope, provider.providerInstanceId)
    const driverKind = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(provider.driverKind) ? provider.driverKind : 'other'
    const status = providerStatus(provider)
    const candidates = unique(provider.models, model => model.id)
    candidates.sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite))
    const models = candidates.slice(0, 64).map(model => ({
      model: model.id, ...effortOf(model), userDecision: { favorite: model.favorite === true },
      recordedLaunches: recordedLaunches(history, provider.providerInstanceId, model.id),
    }))
    return { choiceId, driverKind, status, providerAuth: provider.constraints.includes('Provider is not authenticated.')
      ? 'unauthenticated' : 'unknown', canRunChildTask: provider.canRunChildTask && !provider.constraints.length,
      models, omittedModels: (provider.omittedModels ?? 0) + provider.models.length - models.length }
  })
  const listed = new Set(choices.flatMap(choice => choice.models.map(model => model.model)))
  return {
    environmentId: scope.environmentId, source: 'dev_environment' as const, observedAt: observedAt.toISOString(),
    catalogAge: 'unknown', t3ProjectAdmission: 'unknown_until_launch', subscriptionIdentity: 'unknown',
    executedModel: 'unconfirmed', omittedProviders: capabilities.providers.length - choices.length,
    userDecision: project ? { projectDefault: project === 'unknown' ? project : projectDecision(scope, project) } : {},
    choices, announced: announced.map(model => ({ model, status: listed.has(model) ? 'listed' : 'not_listed' })),
  }
}

export type DevT3Readiness = ReturnType<typeof devT3Readiness>
type Refusal = 'stale_observation' | 'choice_unlisted' | 'model_unlisted' | 'effort_unsupported'
  | 'provider_unavailable' | 'environment_unavailable' | 'environment_mismatch' | 'project_mismatch' | 'project_unknown'

/** A positive result checks only the catalogue, never permission to launch. */
export function validateDevT3Selection(selection: DevT3Selection, target: {
  environmentId: string; t3ProjectId: string; projectConfirmed: boolean; choices: DevT3Readiness['choices'] | null
}, now = new Date()) {
  const checkedAt = now.toISOString()
  const refuse = (refusal: Refusal) => ({ catalogMatch: false as const, refusal, checkedAt })
  if (selection.environmentId !== target.environmentId) return refuse('environment_mismatch')
  if (selection.t3ProjectId !== target.t3ProjectId) return refuse('project_mismatch')
  if (!target.choices) return refuse('environment_unavailable')
  if (!target.projectConfirmed) return refuse('project_unknown')
  const age = now.getTime() - Date.parse(selection.observedAt)
  if (!Number.isFinite(age) || age < 0 || age > 5 * 60_000) return refuse('stale_observation')
  const choice = target.choices.find(item => item.choiceId === selection.choiceId)
  if (!choice) return refuse('choice_unlisted')
  if (choice.status !== 'no_reported_constraint' && choice.status !== 'no_adapter') return refuse('provider_unavailable')
  const model = choice.models.find(item => item.model === selection.model)
  if (!model) return refuse('model_unlisted')
  if (selection.effort !== undefined && !model.efforts.includes(selection.effort)) return refuse('effort_unsupported')
  return { catalogMatch: true as const, checkedAt }
}

import { keyedDigest, type EncryptionKeyRingInput } from '@nessie/runtime'
import { detectSecrets, type DevT3Selection } from '@nessie/schemas'
import { uniqueT3Records, type DevT3Client } from './dev-t3-client.js'

type Capabilities = Awaited<ReturnType<DevT3Client['capabilities']>>
type Provider = NonNullable<Capabilities['providers'][number]>
type Model = NonNullable<Provider['models'][number]>
type Project = Awaited<ReturnType<DevT3Client['projectRead']>>
type Launch = { provider: string | null; model: string | null; count: number; latestAt: Date | null }
type Scope = { organizationId: string; teamId: string; environmentId: string; encryption: EncryptionKeyRingInput }

export const devT3ChoiceId = ({ encryption, organizationId, teamId, environmentId }: Scope, instanceId: string) =>
  // Keep the full MAC in short groups so the shared secret scanner preserves this public handle.
  Buffer.from(keyedDigest(encryption, 'dev.t3-choice',
    JSON.stringify([organizationId, teamId, environmentId, instanceId])).split('.')[1]!, 'base64url')
    .toString('hex').match(/.{16}/gu)!.join('.')

// Include the JSON terminator. A credential ending at @ may acquire a host from the closing quote.
export function safeDevT3Field(value: string) {
  const encoded = JSON.stringify(value)
  return [value, encoded, encoded + '}'].every(text => !detectSecrets(text).length)
}

const effortKeys = new Set(['effort', 'reasoning_effort', 'reasoningEffort', 'thought_level', 'reasoning'])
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
  const efforts = [...new Set(valid)]
  const defaultEffort = typeof option?.default === 'string' && efforts.includes(option.default) ? option.default : null
  const omittedOptions = options.length - (option ? 1 : 0)
  return { effortOptionId: option?.id ?? null, efforts, defaultEffort,
    omittedEfforts: (option?.values.length ?? 0) - efforts.length,
    ...(omittedOptions ? { omittedOptions, otherControls: 'unknown' as const } : {}) }
}

function projectDecision(scope: Scope, project: Project) {
  const selection = project.defaultModelSelection
  if (selection === undefined) return 'unknown' as const
  if (!selection) return null
  if (!safeDevT3Field(selection.model)) return 'unknown' as const
  const options = selection.options?.filter(option => effortKeys.has(option.id)) ?? []
  const effort = options.length === 1 ? options[0] : undefined
  return { t3ProjectId: project.id, choiceId: devT3ChoiceId(scope, selection.instanceId),
    model: selection.model, effortOptionId: effort?.id ?? null,
    effort: typeof effort?.value === 'string' && effort.value.length <= 64 ? effort.value : null }
}

function recordedLaunches(history: Launch[], instanceId: string, modelId: string) {
  // dev_thread_start persists the configured pair, clipped at these lengths.
  // At the boundary a longer sibling may have been clipped, even if it has disappeared.
  if (instanceId.length >= 60 || modelId.length >= 120) return 'ambiguous' as const
  const row = history.find(item => item.provider === instanceId && item.model === modelId)
  return { count: row?.count ?? 0, latestAt: row?.latestAt?.toISOString() ?? null }
}

export function devT3Readiness(scope: Scope, capabilities: Capabilities, observedAt: Date,
  history: Launch[], announced: string[] = [], project?: Project | 'unknown') {
  const providers = uniqueT3Records(capabilities.providers, item => item.providerInstanceId)
  // Keep all usable records for exact checks. The worker caps only the display copy.
  const choices = providers.map(provider => {
    const choiceId = devT3ChoiceId(scope, provider.providerInstanceId)
    const driverKind = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(provider.driverKind) ? provider.driverKind : 'other'
    const status = providerStatus(provider)
    const candidates = uniqueT3Records(provider.models, model => model.id)
      .filter(model => model.id !== '[redacted]' && safeDevT3Field(model.id))
    candidates.sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite))
    const models = candidates.map(model => ({
      model: model.id, ...effortOf(model), userDecision: { favorite: model.favorite === true },
      recordedLaunches: recordedLaunches(history, provider.providerInstanceId, model.id),
    }))
    return { choiceId, driverKind, status, providerAuth: provider.constraints.includes('Provider is not authenticated.')
      ? 'unauthenticated' : 'unknown', canRunChildTask: provider.canRunChildTask && !provider.constraints.length,
      models, omittedModels: (provider.omittedModels ?? 0) + provider.models.length - models.length }
  })
  const omittedProviders = (capabilities.omittedProviders ?? 0) + capabilities.providers.length - choices.length
  const incomplete = omittedProviders > 0 || choices.some(choice => choice.omittedModels > 0)
  const listed = new Set(choices.flatMap(choice => choice.models.map(model => model.model)))
  return {
    environmentId: scope.environmentId, source: 'dev_environment' as const, observedAt: observedAt.toISOString(),
    catalogAge: 'unknown', t3ProjectAdmission: 'unknown_until_launch', subscriptionIdentity: 'unknown',
    executedModel: 'unconfirmed', omittedProviders,
    userDecision: project ? { projectDefault: project === 'unknown' ? project : projectDecision(scope, project) } : {},
    choices, announced: announced.map(model => ({ model, status: listed.has(model) ? 'listed' : incomplete ? 'unconfirmed' : 'not_listed' })),
  }
}

export type DevT3Readiness = ReturnType<typeof devT3Readiness>
type Refusal = 'choice_unconfirmed' | 'model_unconfirmed' | 'effort_unconfirmed' | 'stale_observation' | 'choice_unlisted' | 'model_unlisted' | 'effort_unsupported'
  | 'provider_unavailable' | 'environment_unavailable' | 'environment_mismatch' | 'project_mismatch' | 'project_unknown'

/**
 * C2 must call this server-side inside dev_thread_start with a fresh, full catalogue and project read.
 * A match proves neither launch authority nor provenance of the caller's observedAt.
 */
export function validateDevT3Selection(selection: DevT3Selection, target: {
  environmentId: string; t3ProjectId: string; projectConfirmed: boolean; omittedProviders: number
  choices: DevT3Readiness['choices'] | null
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
  if (!choice) return refuse(target.omittedProviders ? 'choice_unconfirmed' : 'choice_unlisted')
  if (['disabled', 'not_installed', 'unauthenticated', 'provider_error'].includes(choice.status)) {
    return refuse('provider_unavailable')
  }
  const model = choice.models.find(item => item.model === selection.model)
  if (!model) return refuse(choice.omittedModels ? 'model_unconfirmed' : 'model_unlisted')
  if (selection.effort !== undefined && !model.efforts.includes(selection.effort)) {
    return refuse(choice.omittedModels || model.omittedOptions || model.omittedEfforts ? 'effort_unconfirmed' : 'effort_unsupported')
  }
  return { catalogMatch: true as const, checkedAt }
}

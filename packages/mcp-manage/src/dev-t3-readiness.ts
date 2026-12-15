import { createHash } from 'node:crypto'
import type { DevT3Selection } from '@nessie/schemas'
import type { DevT3Client } from './dev-t3-client.js'

type Capabilities = Awaited<ReturnType<DevT3Client['capabilities']>>
type Provider = Capabilities['providers'][number]
type Project = Awaited<ReturnType<DevT3Client['projectRead']>>
type Exercise = { provider: string | null; model: string | null; count: number; latestAt: Date | null }

export const devT3ChoiceId = (environmentId: string, instanceId: string) =>
  createHash('sha256').update(JSON.stringify([environmentId, instanceId])).digest('hex').slice(0, 32)

const drivers = ['codex', 'claudeAgent', 'antigravity', 'gemini', 'cursor', 'opencode', 'kimi', 'grok'] as const
const effortKeys = ['effort', 'reasoningEffort', 'thought_level'] as const

// Exact protocol constants only. Diagnostic text can contain arbitrary account details.
function providerStatus({ constraints, canRunChildTask }: Provider) {
  if (constraints.includes('Provider instance is disabled.')) return 'disabled'
  if (constraints.includes('No V2 provider adapter is registered.')) return 'no_adapter'
  if (constraints.includes('Provider executable is not installed.')) return 'not_installed'
  if (constraints.includes('Provider is not authenticated.')) return 'unauthenticated'
  if (constraints.includes('Provider status is error.') || constraints.includes('Provider driver is unavailable.')) {
    return 'provider_error'
  }
  return !constraints.length && canRunChildTask ? 'available' : 'unknown'
}

function effortOf(model: Provider['models'][number]) {
  const options = model.options?.filter(option => effortKeys.some(key => key === option.id))
  const option = options?.length === 1 ? options[0] : undefined
  const efforts = option?.values.filter((value): value is string => typeof value === 'string') ?? []
  const defaultEffort = typeof option?.default === 'string' && efforts.includes(option.default) ? option.default : null
  return { efforts, defaultEffort }
}

function projectDecision(environmentId: string, project: Project) {
  const selection = project.defaultModelSelection
  if (!selection) return null
  const effort = effortKeys.map(key => selection.options?.[key]).find(value => typeof value === 'string')
  return { t3ProjectId: project.id, choiceId: devT3ChoiceId(environmentId, selection.instanceId),
    model: selection.model, effort: effort ?? null }
}

export function devT3Readiness(environmentId: string, capabilities: Capabilities, observedAt: Date,
  exercises: Exercise[], announced: string[] = [], project?: Project) {
  const choices = capabilities.providers.map(provider => {
    const choiceId = devT3ChoiceId(environmentId, provider.providerInstanceId)
    const driverKind = drivers.find(driver => driver === provider.driverKind) ?? 'other' as const
    const status = providerStatus(provider)
    const models = provider.models.map(model => {
      const usage = exercises.find(row => row.provider === provider.providerInstanceId && row.model === model.id)
      return { model: model.id, listed: true, ...effortOf(model), status,
        userDecision: { favorite: model.favorite === true },
        exercised: { count: usage?.count ?? 0, latestAt: usage?.latestAt?.toISOString() ?? null } }
    })
    return { choiceId, driverKind, status, models, omittedModels: provider.omittedModels ?? 0 }
  })
  const listed = new Set(choices.flatMap(choice => choice.models.map(model => model.model)))
  return {
    environmentId, source: 'dev_environment' as const, observedAt: observedAt.toISOString(), catalogAge: 'unknown' as const,
    unknown: { projectAdmission: 'unknown_until_launch', subscriptionIdentity: 'unknown' } as const,
    userDecision: project ? { projectDefault: projectDecision(environmentId, project) } : {},
    choices, announced: announced.map(model => ({ model, status: listed.has(model) ? 'listed' : 'not_listed' })),
  }
}

export type DevT3Readiness = ReturnType<typeof devT3Readiness>
type Refusal = 'stale_observation' | 'choice_unlisted' | 'model_unlisted' | 'effort_unsupported'
  | 'provider_unavailable' | 'environment_unavailable'

/** Always pass a fresh, authorised read. A positive result checks only the catalogue, never permission to launch. */
export function validateDevT3Selection(selection: DevT3Selection, choices: DevT3Readiness['choices'] | null,
  now = new Date()) {
  const checkedAt = now.toISOString()
  const refuse = (refusal: Refusal) => ({ ok: false as const, refusal, checkedAt })
  if (!choices) return refuse('environment_unavailable')
  const age = now.getTime() - Date.parse(selection.observedAt)
  if (!Number.isFinite(age) || age < 0 || age > 5 * 60_000) return refuse('stale_observation')
  const choice = choices.find(item => item.choiceId === selection.choiceId)
  if (!choice) return refuse('choice_unlisted')
  if (choice.status !== 'available') return refuse('provider_unavailable')
  const model = choice.models.find(item => item.model === selection.model)
  if (!model) return refuse('model_unlisted')
  if (selection.effort !== undefined && !model.efforts.includes(selection.effort)) return refuse('effort_unsupported')
  return { ok: true as const, checkedAt }
}

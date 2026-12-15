import assert from 'node:assert/strict'
import test from 'node:test'
import { DevT3ReadinessInputSchema } from '@nessie/schemas'
import { DevT3Client } from '../src/dev-t3-client.js'
import { devT3ChoiceId, devT3Readiness, validateDevT3Selection } from '../src/dev-t3-readiness.js'

const now = new Date('2026-12-15T12:00:00Z')
const identity = 'personal@example.test'
const option = { id: 'reasoningEffort', values: ['medium', 'high'], default: 'high' }
const model = { id: 'example', favorite: true as const, options: [option, { id: 'serviceTier', values: ['priority'] }] }
const provider = { providerInstanceId: identity, displayName: identity, driverKind: 'codex',
  models: [model], constraints: [], canRunChildTask: true, omittedModels: 3 }
const selection = { choiceId: devT3ChoiceId('env', identity), model: model.id, effort: 'high',
  reason: 'Review changes', observedAt: now.toISOString() }
const clientFor = (structuredContent: Record<string, unknown>) => new DevT3Client(
  async () => ({ isError: false, content: [], structuredContent }), async () => {})

test('the read contract strips labels, raw options and account details and never requests a probe', async () => {
  const calls: unknown[] = []
  const client = new DevT3Client(async (tool, args) => {
    calls.push([tool, args])
    return { isError: false, content: [], structuredContent: tool === 'orchestrator_capabilities'
      ? { providers: [provider, { ...provider, providerInstanceId: 'other', driverKind: identity,
        constraints: [identity] }], inheritedModel: identity }
      : { id: 'project', workspaceRoot: identity, defaultModelSelection: { instanceId: identity,
        model: model.id, options: { reasoningEffort: 'medium', serviceTier: identity } } } }
  }, async () => {})
  const capabilities = await client.capabilities()
  const project = await client.projectRead('project')
  assert.deepEqual(calls, [['orchestrator_capabilities', {}], ['t3_project_read', { projectId: 'project' }]])
  assert.ok(!('displayName' in capabilities.providers[0]!))
  assert.ok(!('workspaceRoot' in project))
  const result = devT3Readiness('env', capabilities, now, [
    { provider: identity, model: model.id, count: 2, latestAt: now },
  ], ['example', 'future'], project)
  assert.ok(!JSON.stringify(result).includes(identity))
  assert.equal(result.choices[0]?.choiceId, selection.choiceId)
  assert.notEqual(devT3ChoiceId('another', identity), selection.choiceId)
  assert.notEqual(devT3ChoiceId('env', 'other'), selection.choiceId)
  assert.equal(result.choices[1]?.driverKind, 'other')
  assert.equal(result.choices[1]?.status, 'unknown')
  assert.equal(result.choices[0]?.omittedModels, 3)
  assert.deepEqual(result.choices[0]?.models[0], {
    model: 'example', listed: true, status: 'available', efforts: ['medium', 'high'], defaultEffort: 'high',
    userDecision: { favorite: true }, exercised: { count: 2, latestAt: now.toISOString() },
  })
  assert.deepEqual(result.userDecision.projectDefault, { t3ProjectId: 'project',
    choiceId: selection.choiceId, model: 'example', effort: 'medium' })
  assert.deepEqual(result.announced, [{ model: 'example', status: 'listed' }, { model: 'future', status: 'not_listed' }])
  assert.equal(result.unknown.projectAdmission, 'unknown_until_launch')
})

test('only declared efforts survive and diagnostic prose has no authority', () => {
  for (const id of ['effort', 'thought_level', 'reasoningEffort', 'fastMode', 'cyberAccessProgram', 'ultracode']) {
    const choices = devT3Readiness('env', { providers: [{ ...provider,
      models: [{ id: 'm', options: [{ ...option, id }] }] }] }, now, []).choices
    assert.deepEqual(choices[0]?.models[0]?.efforts,
      ['effort', 'thought_level', 'reasoningEffort'].includes(id) ? option.values : [])
  }
  for (const [constraint, status] of Object.entries({
    'Provider instance is disabled.': 'disabled', 'Provider executable is not installed.': 'not_installed',
    'Provider is not authenticated.': 'unauthenticated', 'Provider status is error.': 'provider_error',
    'No V2 provider adapter is registered.': 'no_adapter', [identity]: 'unknown',
  })) {
    const result = devT3Readiness('env', { providers: [{ ...provider, constraints: [constraint] }] }, now, [])
    assert.equal(result.choices[0]?.models[0]?.status, status)
    assert.ok(!JSON.stringify(result).includes(identity))
  }
})

test('invalid or oversized reads fail closed and cannot echo the upstream response', async () => {
  for (const providers of [Array.from({ length: 17 }, (_, i) => ({ ...provider, providerInstanceId: String(i) })),
    [{ ...provider, models: Array(9).fill(model) }], [{ ...provider, constraints: [identity.repeat(100)] }],
    [{ ...provider, models: [{ id: 'x', options: [{ id: 'effort', values: Array(11).fill('low') }] }] }],
    [{ ...provider, canRunChildTask: 'yes' }], [provider, provider]]) {
    await assert.rejects(clientFor({ providers }).capabilities(), { state: 'invalid_response' })
  }
  await assert.rejects(clientFor({ id: 'other', defaultModelSelection: null }).projectRead('project'),
    { state: 'invalid_response' })
  for (const input of [{ announced: Array(21).fill('id') }, { selection: { ...selection, reason: 'x'.repeat(301) } },
    { refresh: true }, { search: 'example' }]) assert.equal(DevT3ReadinessInputSchema.safeParse(input).success, false)
})

test('preflight checks the exact fresh choice, refuses stale and future observations and never substitutes', () => {
  const { choices } = devT3Readiness('env', { providers: [provider] }, now, [])
  assert.deepEqual(validateDevT3Selection(selection, choices, now), { ok: true, checkedAt: now.toISOString() })
  for (const [change, refusal] of [
    [{ observedAt: new Date(+now - 300_001).toISOString() }, 'stale_observation'],
    [{ observedAt: new Date(+now + 1).toISOString() }, 'stale_observation'],
    [{ choiceId: 'other' }, 'choice_unlisted'], [{ model: 'future' }, 'model_unlisted'],
    [{ effort: 'priority' }, 'effort_unsupported'],
  ] as const) {
    assert.equal(validateDevT3Selection({ ...selection, ...change }, choices, now).refusal, refusal)
  }
  assert.equal(validateDevT3Selection(selection, null, now).refusal, 'environment_unavailable')
  const unhealthy = devT3Readiness('env', { providers: [{ ...provider, canRunChildTask: false }] }, now, [])
  assert.equal(validateDevT3Selection(selection, unhealthy.choices, now).refusal, 'provider_unavailable')
})

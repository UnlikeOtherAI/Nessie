import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { keyedDigest } from '@nessie/runtime'
import { DevT3ReadinessInputSchema } from '@nessie/schemas'
import { DevT3Client } from '../src/dev-t3-client.js'
import { devT3ChoiceId, devT3Readiness, validateDevT3Selection } from '../src/dev-t3-readiness.js'

const now = new Date('2026-12-15T12:00:00Z')
const scope = { environmentId: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(), encryption: 'fixture' }
const identity = 'personal@example.test'
const option = { id: 'reasoningEffort', values: ['medium', 'high'], default: 'high' }
const model = { id: 'example', favorite: true, options: [option, { id: 'serviceTier', values: ['priority'] }] }
const provider = { providerInstanceId: identity, displayName: identity, driverKind: 'codex',
  models: [model], constraints: [], canRunChildTask: true, omittedModels: 3 }
const selection = { environmentId: scope.environmentId, t3ProjectId: 'project',
  choiceId: devT3ChoiceId(scope, identity), model: model.id, effort: 'high',
  reason: 'Review changes', observedAt: now.toISOString() }
const clientFor = (structuredContent: Record<string, unknown>) => new DevT3Client(
  async () => ({ isError: false, content: [], structuredContent }), async () => {})

test('the catalogue and both project option formats use the same scoped key and strip account details', async () => {
  const capabilities = await clientFor({ providers: [provider, { ...provider, providerInstanceId: 'other',
    driverKind: identity, constraints: [identity] }], inheritedModel: identity }).capabilities()
  assert.ok(!('displayName' in capabilities.providers[0]!))
  const { encryption, organizationId, teamId, environmentId } = scope
  assert.equal(selection.choiceId, keyedDigest(encryption, 'dev.t3-choice',
    JSON.stringify([organizationId, teamId, environmentId, identity])))
  for (const field of Object.keys(scope)) {
    assert.notEqual(devT3ChoiceId({ ...scope, [field]: randomUUID() }, identity), selection.choiceId)
  }
  for (const options of [[{ id: 'reasoningEffort', value: 'medium' }, { id: 'serviceTier', value: identity }],
    { reasoningEffort: 'medium', serviceTier: identity }]) {
    const project = await clientFor({ id: 'project', workspaceRoot: identity,
      defaultModelSelection: { instanceId: identity, model: model.id, options } }).projectRead('project')
    assert.ok(!('workspaceRoot' in project))
    const result = devT3Readiness(scope, capabilities, now, [
      { provider: identity, model: model.id, count: 2, latestAt: now },
    ], ['example', 'future'], project)
    assert.ok(!JSON.stringify(result).includes(identity))
    assert.equal(result.choices[0]?.choiceId, selection.choiceId)
    assert.equal(result.choices[1]?.driverKind, 'other')
    assert.equal(result.choices[1]?.status, 'unknown')
    assert.equal(result.choices[0]?.omittedModels, 3)
    assert.deepEqual(result.choices[0]?.models[0]?.recordedLaunches, { count: 2, latestAt: now.toISOString() })
    assert.deepEqual(result.userDecision.projectDefault, { t3ProjectId: 'project', choiceId: selection.choiceId,
      model: 'example', effortOptionId: 'reasoningEffort', effort: 'medium' })
    assert.deepEqual(result.announced, [{ model: 'example', status: 'listed' }, { model: 'future', status: 'not_listed' }])
    assert.equal(result.t3ProjectAdmission, 'unknown_until_launch')
    assert.equal(result.executedModel, 'unconfirmed')
  }
})

test('keeps full catalogues, favourites and valid siblings while counting ambiguous or oversized omissions', async () => {
  const models = Array.from({ length: 9 }, (_, i) => ({ id: 'm' + i, favorite: i === 8 }))
  const long = 'x'.repeat(160)
  const instanceId = 'a'.repeat(64)
  const others = Array.from({ length: 17 }, (_, i) => ({ ...provider, providerInstanceId: String(i) }))
  const wire = await clientFor({ providers: [{ ...provider, models: [...models,
    { id: long }, { id: 'duplicate' }, { id: 'duplicate' }, { id: 'x'.repeat(201) },
    { id: 'option', options: [{ ...option, values: ['low', 'x'.repeat(65)] }] }] },
  { ...provider, providerInstanceId: instanceId }, ...others,
  ...['repeat', 'repeat', 'x'.repeat(201)].map(providerInstanceId => ({ ...provider, providerInstanceId }))] }).capabilities()
  const report = devT3Readiness(scope, wire, now, [
    { provider: instanceId.slice(0, 60), model: model.id, count: 1, latestAt: now },
    { provider: identity, model: long.slice(0, 120), count: 1, latestAt: now },
  ])
  assert.equal(report.omittedProviders, 3)
  assert.equal(report.choices.length, 19)
  const first = report.choices[0]!
  assert.equal(first.models.length, 11)
  assert.equal(first.models[0]?.model, 'm8')
  assert.equal(first.models[0]?.userDecision.favorite, true)
  assert.equal(first.omittedModels, 6)
  assert.equal(first.models.find(item => item.model === long)?.recordedLaunches, 'ambiguous')
  assert.equal(report.choices[1]?.models[0]?.recordedLaunches, 'ambiguous')
  const control = first.models.find(item => item.model === 'option')
  assert.deepEqual(control?.efforts, ['low'])
  assert.equal(control?.omittedEfforts, 1)
})

test('ACP reasoning retains its identifier and reports unclassified or conflicting controls', async () => {
  for (const id of ['effort', 'thought_level', 'reasoningEffort', 'reasoning']) {
    const wire = await clientFor({ providers: [{ ...provider, driverKind: 'acpRegistry', models: [
      { id: 'opencode-go/deepseek-v4.1-flash', options: [{ ...option, id }, { id: 'fastMode', values: [true, false] }] },
      { id: 'conflict', options: [option, { ...option, id }] },
    ] }] }).capabilities()
    const choice = devT3Readiness(scope, wire, now, []).choices[0]!
    assert.equal(choice.driverKind, 'acpRegistry')
    assert.equal(choice.models[0]?.effortOptionId, id)
    assert.deepEqual(choice.models[0]?.efforts, ['medium', 'high'])
    assert.equal(choice.models[0]?.defaultEffort, 'high')
    assert.equal(choice.models[0]?.otherControls, 'unknown')
    assert.deepEqual(choice.models[1]?.efforts, [])
  }
})

test('a malformed project title or duplicate ID does not hide other projects', async () => {
  const listed = { id: 'kept', title: 'Ready' }
  const duplicate = { id: 'duplicate', title: 'Duplicate' }
  const page = await clientFor({ projects: [listed, duplicate, duplicate, { id: 'wide', title: 'x'.repeat(201) }],
    nextCursor: null }).projectPreview()
  assert.deepEqual(page, { projects: [listed], projectsTruncated: true })
})

test('wire and input boundaries reject malformed envelopes and unbound selections', async () => {
  await assert.rejects(clientFor({ providers: 'wrong type' }).capabilities(), { state: 'invalid_response' })
  await assert.rejects(clientFor({ id: 'other', defaultModelSelection: null }).projectRead('project'),
    { state: 'invalid_response' })
  assert.ok(DevT3ReadinessInputSchema.safeParse({ selection }).success)
  for (const input of [{ announced: Array(21).fill('id') }, { selection: { ...selection, reason: 'x'.repeat(301) } },
    { selection: { ...selection, environmentId: undefined } }, { selection: { ...selection, t3ProjectId: undefined } },
    { refresh: true }, { search: 'example' }]) assert.equal(DevT3ReadinessInputSchema.safeParse(input).success, false)
})

test('catalogue match binds both IDs and never asserts project permission or authentication', () => {
  const { choices } = devT3Readiness(scope, { providers: [provider] }, now, [])
  const target = { environmentId: scope.environmentId, t3ProjectId: 'project', choices, projectConfirmed: true }
  assert.equal(choices[0]?.providerAuth, 'unknown')
  assert.equal(choices[0]?.status, 'no_reported_constraint')
  assert.deepEqual(validateDevT3Selection(selection, target, now), { catalogMatch: true, checkedAt: now.toISOString() })
  for (const [change, refusal] of [
    [{ observedAt: new Date(+now - 300_001).toISOString() }, 'stale_observation'],
    [{ observedAt: new Date(+now + 1).toISOString() }, 'stale_observation'],
    [{ choiceId: 'other' }, 'choice_unlisted'], [{ model: 'future' }, 'model_unlisted'],
    [{ environmentId: randomUUID() }, 'environment_mismatch'], [{ t3ProjectId: 'other' }, 'project_mismatch'],
    [{ effort: 'priority' }, 'effort_unsupported'],
  ] as const) {
    assert.equal(validateDevT3Selection({ ...selection, ...change }, target, now).refusal, refusal)
  }
  assert.equal(validateDevT3Selection(selection, { ...target, choices: null }, now).refusal, 'environment_unavailable')
  assert.equal(validateDevT3Selection(selection, { ...target, projectConfirmed: false }, now).refusal, 'project_unknown')
  for (const [constraint, status] of Object.entries({
    'Provider instance is disabled.': 'disabled', 'Provider executable is not installed.': 'not_installed',
    'Provider is not authenticated.': 'unauthenticated', 'Provider status is error.': 'provider_error',
    'No V2 provider adapter is registered.': 'no_adapter', [identity]: 'unknown',
  })) {
    const constrained = { ...provider, canRunChildTask: false, constraints: [constraint] }
    const report = devT3Readiness(scope, { providers: [constrained] }, now, [])
    assert.equal(report.choices[0]?.status, status)
    assert.equal(report.choices[0]?.canRunChildTask, false)
    assert.equal(validateDevT3Selection(selection, { ...target, choices: report.choices }, now).catalogMatch, status === 'no_adapter')
    assert.ok(!JSON.stringify(report).includes(identity))
  }
})

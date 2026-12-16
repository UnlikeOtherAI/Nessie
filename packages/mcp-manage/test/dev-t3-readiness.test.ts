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
  assert.equal(Buffer.from(selection.choiceId.split('.').join(''), 'hex').toString('base64url'),
    keyedDigest(encryption, 'dev.t3-choice', JSON.stringify([organizationId, teamId, environmentId, identity])).split('.')[1])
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
  for (const id of ['effort', 'thought_level', 'reasoningEffort', 'reasoning', 'reasoning_effort']) {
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
  const target = { environmentId: scope.environmentId, t3ProjectId: 'project', choices, projectConfirmed: true, omittedProviders: 0 }
  assert.equal(choices[0]?.providerAuth, 'unknown')
  assert.equal(choices[0]?.status, 'no_reported_constraint')
  assert.deepEqual(validateDevT3Selection(selection, target, now), { catalogMatch: true, checkedAt: now.toISOString() })
  for (const [change, refusal] of [
    [{ observedAt: new Date(+now - 300_001).toISOString() }, 'stale_observation'],
    [{ observedAt: new Date(+now + 1).toISOString() }, 'stale_observation'],
    [{ choiceId: 'other' }, 'choice_unlisted'], [{ model: 'future' }, 'model_unconfirmed'],
    [{ environmentId: randomUUID() }, 'environment_mismatch'], [{ t3ProjectId: 'other' }, 'project_mismatch'],
    [{ effort: 'priority' }, 'effort_unconfirmed'],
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
    const result = validateDevT3Selection(selection, { ...target, choices: report.choices }, now)
    assert.equal(result.catalogMatch, status === 'no_adapter' || status === 'unknown')
    if (!result.catalogMatch) assert.equal(result.refusal, 'provider_unavailable')
    assert.ok(!JSON.stringify(report).includes(identity))
  }
})

test('an omitted provider cannot prove that a choice is unlisted', async () => {
  for (const input of [{ providers: [{}] }, { providers: [provider, provider] },
    { providers: [{ ...provider, providerInstanceId: 'p'.repeat(201) }] }, { providers: [], omittedProviders: 2 }]) {
    const wire = await clientFor(input).capabilities()
    const report = devT3Readiness(scope, wire, now, [], [model.id])
    assert.equal(report.announced[0]?.status, 'not_listed')
    assert.equal(validateDevT3Selection(selection, { ...selection, ...report, projectConfirmed: true }, now).refusal,
      'choice_unconfirmed')
  }
})

test('machine catalogue absences never disprove workspace models and missing controls stay unconfirmed', async () => {
  const check = async (models: unknown[]) => {
    const wire = await clientFor({ providers: [{ ...provider, models, omittedModels: 0 }] }).capabilities()
    const report = devT3Readiness(scope, wire, now, [], ['missing'])
    const target = { ...selection, ...report, projectConfirmed: true }
    assert.equal(report.scope, 'machine')
    assert.equal(report.t3ProjectCompatibility, 'unconfirmed')
    assert.equal(report.announced[0]?.status, 'not_listed')
    assert.equal(validateDevT3Selection({ ...selection, model: 'missing' }, target, now).refusal,
      'model_unconfirmed')
    return validateDevT3Selection({ ...selection, effort: 'absent' }, target, now).refusal
  }
  const exact = { ...model, options: [option] }
  assert.equal(await check([exact]), 'effort_unsupported')
  assert.equal(await check([exact, null]), 'effort_unconfirmed')
  assert.equal(await check([{ ...model, options: [{ ...option, values: ['low', 'x'.repeat(65)] }] }]),
    'effort_unconfirmed')
  assert.equal(await check([{ ...model, options: [null] }]), 'effort_unconfirmed')
})

test('validation and announcement checks include providers, models and efforts beyond the display caps', () => {
  const models = Array.from({ length: 65 }, (_, n) => ({ id: 'm' + n,
    options: [{ id: 'reasoning_effort', values: Array.from({ length: 17 }, (_, i) => 'e' + i) }] }))
  const providers = Array.from({ length: 33 }, (_, n) => ({ ...provider, providerInstanceId: 'p' + n,
    models: n === 32 ? models : [] }))
  const report = devT3Readiness(scope, { providers }, now, [], ['m64'])
  assert.equal(report.announced[0]?.status, 'listed')
  assert.equal(validateDevT3Selection({ ...selection, choiceId: devT3ChoiceId(scope, 'p32'), model: 'm64', effort: 'e16' },
    { ...selection, ...report, projectConfirmed: true }, now).catalogMatch, true)
})

test('the storage boundary alone is ambiguous even when a longer sibling has disappeared', () => {
  for (const length of [60, 61]) {
    const id = 'p'.repeat(length)
    const report = devT3Readiness(scope, { providers: [{ ...provider, providerInstanceId: id }] }, now,
      [{ provider: id.slice(0, 60), model: model.id, count: 3, latestAt: now }])
    assert.equal(report.choices[0]?.models[0]?.recordedLaunches, 'ambiguous')
  }
  for (const lengths of [[120], [120, 121]]) {
    const models = lengths.map(n => ({ id: 'm'.repeat(n) }))
    const report = devT3Readiness(scope, { providers: [{ ...provider, models }] }, now,
      [{ provider: identity, model: models[0]!.id, count: 3, latestAt: now }])
    assert.ok(report.choices[0]?.models.every(row => row.recordedLaunches === 'ambiguous'))
  }
})

test('a bad default cannot lose the project, and invalid legacy options do not discard valid ones', async () => {
  const read = (model: string) => clientFor({ id: 'project', defaultModelSelection: { instanceId: identity, model,
    options: { ' reasoning_effort ': ' high ', other: 23, invalid: null, blank: ' ', '': true } } }).projectRead('project')
  const long = await read('a'.repeat(201))
  assert.equal(long.id, 'project')
  assert.equal(devT3Readiness(scope, { providers: [] }, now, [], [], long).userDecision.projectDefault, 'unknown')
  assert.deepEqual((await read('valid')).defaultModelSelection?.options, [{ id: 'reasoning_effort', value: 'high' }])
})

test('unsafe efforts and project IDs never become choices, defaults or successful matches', async () => {
  const unsafe = ['https://u:p@host.example', '[redacted]']
  const kept = { id: 'safe', title: 'Ready' }
  const page = await clientFor({ projects: [kept, ...unsafe.map(id => ({ id, title: 'Hidden' }))],
    nextCursor: null }).projectPreview()
  assert.deepEqual(page, { projects: [kept], projectsTruncated: true })
  for (const value of unsafe) {
    const options = [{ ...option, values: ['low', ...unsafe], default: value }]
    const wire = { providers: [{ ...provider, models: [{ ...model, options }], omittedModels: 0 }] }
    const project = { id: kept.id, defaultModelSelection: { instanceId: identity, model: model.id,
      options: [{ id: option.id, value }] } }
    const report = devT3Readiness(scope, wire, now, [], [], project)
    const entry = report.choices[0]!.models[0]!
    assert.deepEqual(entry.efforts, ['low'])
    assert.equal(entry.omittedEfforts, 2)
    assert.equal(entry.defaultEffort, null)
    const decision = report.userDecision.projectDefault
    assert.ok(decision && decision !== 'unknown')
    assert.equal(decision.effort, null)
    const hidden = devT3Readiness(scope, wire, now, [], [], { ...project, id: value })
    assert.equal(hidden.userDecision.projectDefault, 'unknown')
    const target = { ...selection, ...report, projectConfirmed: true }
    assert.equal(validateDevT3Selection({ ...selection, effort: value }, target, now).refusal, 'effort_unconfirmed')
  }
})

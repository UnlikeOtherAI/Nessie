import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { findInstalledOriginalMessage, InstalledJourneyOperationSchema } from './fixtures/chatgpt-installed-operations.js'
import { assertInstalledFixtureDatabase, assertInstalledFixtureResumeId } from './fixtures/chatgpt-installed-server.js'
import { installedConsoleStatus } from './fixtures/chatgpt-installed-native.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

test('foreground console validates both status publications and consumes the completed status', () => {
  const final = { version: 1, profiles: [], reason: null,
    restriction: 'unisolated_terminal_coding_and_custom_stdio_blocked' }
  const initial = { ...final, reason: 'connection_unavailable' }
  assert.deepEqual(installedConsoleStatus(`${JSON.stringify(initial)}\n${JSON.stringify(final)}\n`), final)
  assert.throws(() => installedConsoleStatus(`${JSON.stringify(initial)}\nunknown output\n`))
  assert.throws(() => installedConsoleStatus(''))
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('installed resume verifies original Run ownership without a thread display agent', async t => {
  const f = await personalAdmissionFixture(t)
  const scope = { ownerUserId: f.owner.id, organizationId: f.seed.organizationId, teamId: f.teamId }
  assert.equal(f.thread.agentId, null)
  const original = await findInstalledOriginalMessage(f.prisma, scope, f.origin.id)
  assert.equal(original?.triggerMessageId, f.origin.id)
  for (const change of [{ ownerUserId: randomUUID() }, { organizationId: randomUUID() },
    { teamId: randomUUID() }]) {
    assert.equal(await findInstalledOriginalMessage(f.prisma, { ...scope, ...change }, f.origin.id), null)
  }
  assert.equal(await findInstalledOriginalMessage(f.prisma, scope, randomUUID()), null)
  await f.prisma.agent.update({ where: { id: f.seed.agentId }, data: { visibility: 'team' } })
  assert.equal(await findInstalledOriginalMessage(f.prisma, scope, f.origin.id), null)
})

test('installed companion refuses ordinary databases and arbitrary native/auth control input', () => {
  assert.equal(assertInstalledFixtureResumeId(undefined), null)
  const resumeId = randomUUID()
  assert.equal(assertInstalledFixtureResumeId(resumeId), resumeId)
  assert.throws(() => assertInstalledFixtureResumeId('another-database-or-account'))
  assert.throws(() => assertInstalledFixtureDatabase(undefined))
  assert.throws(() => assertInstalledFixtureDatabase('postgresql://localhost/nessie_shared'))
  assert.equal(assertInstalledFixtureDatabase('postgresql://localhost/nessie_chatgpt_installed_68c7'),
    'postgresql://localhost/nessie_chatgpt_installed_68c7')
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-pair' }).success, true)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-resume',
    profileId: randomUUID() }).success, true)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-resume',
    profileId: '/other-profile' }).success, false)
  for (const extra of [{ token: 'forbidden' }, { command: 'other-program' }, { stateDir: '/other-account' },
    { env: { OPENAI_API_KEY: 'forbidden' } }, { credentials: {} }]) {
    assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-start', ...extra }).success, false)
  }
  const inventory = { operation: 'inventory', executorId: randomUUID(), profileId: randomUUID(),
    providerModelId: 'fixture-model' }
  assert.equal(InstalledJourneyOperationSchema.safeParse(inventory).success, true)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ ...inventory, ready: true }).success, false)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ ...inventory, timeoutMs: 120001 }).success, false)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-background',
    enabled: true, expectedRevision: null }).success, true)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-background',
    enabled: true, expectedRevision: 0 }).success, false)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-wire', stateDir: '/other' }).success, false)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'automation-authorize', triggerId: randomUUID(),
    authorize: true, expectedRevision: 0 }).success, true)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'automation-create', agentId: randomUUID(),
    grant: { authorized: true } }).success, false)
})

import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { mock } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createRealtimeResourceFixture } from '../test/support/realtime-resource-fixture.js'

assert.ok(process.env.DATABASE_URL, 'Export the dedicated evaluator DB07 URL')
assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_07')
const directory = process.argv[2]
assert.ok(directory && isAbsolute(directory))
assert.ok(!directory.replaceAll('\\', '/').includes('/.worktrees/'))
const deferred = () => {
  let release!: () => void
  return { promise: new Promise<void>((done) => { release = done }), release: () => release() }
}
const assertAbsent = async (userIds: string[], organizationId: string | undefined) => {
  const observer = new PrismaClient()
  try {
    assert.equal(userIds.length, 2, 'both fixture ids are owned before either user INSERT')
    assert.equal(await observer.user.count({ where: { id: { in: userIds } } }), 0)
    assert.ok(organizationId)
    assert.equal(await observer.organization.count({ where: { id: organizationId } }), 0)
  } finally { await observer.$disconnect() }
}
const interruptWrites = (failure: Error, firstMayContinue?: Promise<void>) => {
  const userIds: string[] = []
  let organizationId: string | undefined
  const secondCommitted = deferred()
  const queries = (raw: PrismaClient): PrismaClient => raw.$extends({ query: {
    organization: { async create({ args, query }) {
      assert.ok(args.data.id, 'own the organization before its INSERT')
      organizationId = args.data.id
      return query(args)
    } },
    user: { async create({ args, query }) {
      assert.ok(args.data.id, 'own each user before its INSERT')
      const position = userIds.push(args.data.id)
      if (position === 1) await firstMayContinue
      const value = await query(args)
      if (position === 2) { secondCommitted.release(); throw failure }
      return value
    } },
    // Query extensions omit event APIs from their type. Measurement stays on
    // raw, and every database operation here uses the real query callback.
  } }) as unknown as PrismaClient
  return { queries, userIds, organizationId: () => organizationId, secondCommitted }
}

const verifyPartialSetup = async () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const app = Fastify()
  const holdFirst = deferred()
  const primary = new Error('Fixture second INSERT response failed after its real commit')
  const observed = interruptWrites(primary, holdFirst.promise)
  const close = mock.method(app, 'close')
  const operation = createRealtimeResourceFixture(1, 0, { prisma, app, queries: observed.queries }).then(
    (fixture) => ({ fixture }), (error: unknown) => ({ error }))
  try {
    await Promise.race([observed.secondCommitted.promise, operation.then((result) => {
      if ('error' in result) throw result.error
      throw new Error('Fixture unexpectedly completed before the held-INSERT control')
    })])
    await setImmediate()
    assert.equal(observed.userIds.length, 2)
    assert.equal(close.mock.callCount(), 0, 'cleanup cannot race the still-held first INSERT')
    holdFirst.release()
    const result = await operation
    assert.ok('error' in result)
    assert.equal(result.error, primary, 'successful cleanup preserves the original setup error')
    assert.equal(close.mock.callCount(), 1)
    await assertAbsent(observed.userIds, observed.organizationId())
    console.log('Fixture partial-INSERT control: ownedUsers=2 remainingUsers=0 remainingOrganizations=0')
  } finally {
    holdFirst.release()
    const settled = await operation
    if ('fixture' in settled) await settled.fixture.cleanup()
    close.mock.restore()
    await app.close(); await prisma.$disconnect()
  }
}

const verifyCloseFailure = async () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const app = Fastify()
  const primary = new Error('Fixture user response failed after its real commit')
  const closing = new Error('Fixture app close failed after real close')
  const observed = interruptWrites(primary)
  const closeApp = app.close.bind(app)
  const close = mock.method(app, 'close', async () => { await closeApp(); throw closing })
  try {
    await assert.rejects(createRealtimeResourceFixture(1, 0, { prisma, app, queries: observed.queries }), (error) => {
      assert.ok(error instanceof AggregateError)
      assert.equal(error.cause, primary)
      assert.deepEqual(error.errors, [primary, closing])
      return true
    })
    assert.equal(close.mock.callCount(), 1)
    await assertAbsent(observed.userIds, observed.organizationId())
    console.log('Fixture app-close control: ownedUsers=2 remainingUsers=0 remainingOrganizations=0 '
      + 'primaryCauseRetained=true')
  } finally {
    close.mock.restore()
    await app.close(); await prisma.$disconnect()
  }
}

// Dedicated-DB evaluator preconditions, run by the registered resource task;
// these are not represented as ordinary package/CI unit-test coverage.
const completed: string[] = []
try {
  await verifyPartialSetup()
  completed.push('partial-setup-after-real-write')
  await verifyCloseFailure()
  completed.push('real-close-failure-with-original-setup-cause')
} finally {
  await writeFile(resolve(directory, 'fixture-lifetime-controls.json'), `${JSON.stringify({
    requiredControls: 2, completed,
    boundary: 'Real DB07 ownership/failure controls before measured resource children; no application test claim.',
  }, null, 2)}\n`)
}

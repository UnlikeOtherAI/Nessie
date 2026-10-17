import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { mock, test } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createRealtimeResourceFixture } from '../test/support/realtime-resource-fixture.js'

assert.ok(process.env.DATABASE_URL, 'Export the dedicated evaluator DB07 URL')
assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_07')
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

test('resource fixture waits for both owned INSERTs before cleaning up a partial setup failure', async () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const app = Fastify()
  const userIds: string[] = []
  const holdFirst = deferred()
  const secondCommitted = deferred()
  const primary = new Error('Fixture second INSERT response failed after its real commit')
  const createUser = prisma.user.create.bind(prisma.user)
  const userCreate = mock.method(prisma.user, 'create', async (args: Prisma.UserCreateArgs) => {
    assert.equal(typeof args.data.id, 'string')
    const position = userIds.push(args.data.id!)
    if (position === 1) await holdFirst.promise
    const value = await createUser(args)
    if (position === 2) { secondCommitted.release(); throw primary }
    return value
  })
  const organizationCreate = mock.method(prisma.organization, 'create')
  const close = mock.method(app, 'close')
  const disconnected = mock.method(prisma, '$disconnect')
  const operation = createRealtimeResourceFixture(1, 0, { prisma, app }).then(
    (fixture) => ({ fixture }), (error: unknown) => ({ error }))
  try {
    await Promise.race([secondCommitted.promise, operation.then((result) => {
      if ('error' in result) throw result.error
      throw new Error('Fixture unexpectedly completed before the held-INSERT control')
    })])
    await setImmediate()
    assert.equal(userIds.length, 2)
    assert.equal(close.mock.callCount(), 0, 'cleanup cannot race the still-held first INSERT')
    assert.equal(disconnected.mock.callCount(), 0)
    holdFirst.release()
    const result = await operation
    assert.ok('error' in result)
    assert.equal(result.error, primary, 'successful cleanup preserves the original setup error')
    assert.equal(close.mock.callCount(), 1)
    assert.equal(disconnected.mock.callCount(), 1)
    const organization = await organizationCreate.mock.calls[0]!.result
    await assertAbsent(userIds, organization?.id)
    console.log('Fixture partial-INSERT control: ownedUsers=2 remainingUsers=0 remainingOrganizations=0')
  } finally {
    holdFirst.release()
    const settled = await operation
    if ('fixture' in settled) await settled.fixture.cleanup()
    userCreate.mock.restore(); organizationCreate.mock.restore(); close.mock.restore(); disconnected.mock.restore()
    await app.close(); await prisma.$disconnect()
  }
})

test('resource fixture cleans DB and retains setup cause when real app close reports failure', async () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const app = Fastify()
  const userIds: string[] = []
  const primary = new Error('Fixture user response failed after its real commit')
  const closing = new Error('Fixture app close failed after real close')
  const createUser = prisma.user.create.bind(prisma.user)
  const closeApp = app.close.bind(app)
  const userCreate = mock.method(prisma.user, 'create', async (args: Prisma.UserCreateArgs) => {
    assert.equal(typeof args.data.id, 'string')
    const position = userIds.push(args.data.id!)
    const value = await createUser(args)
    if (position === 2) throw primary
    return value
  })
  const organizationCreate = mock.method(prisma.organization, 'create')
  const close = mock.method(app, 'close', async () => { await closeApp(); throw closing })
  const disconnected = mock.method(prisma, '$disconnect')
  try {
    await assert.rejects(createRealtimeResourceFixture(1, 0, { prisma, app }), (error: unknown) => {
      assert.ok(error instanceof AggregateError)
      assert.equal(error.cause, primary)
      assert.deepEqual(error.errors, [primary, closing])
      return true
    })
    assert.equal(close.mock.callCount(), 1)
    assert.equal(disconnected.mock.callCount(), 1, 'close failure must not skip disconnect')
    const organization = await organizationCreate.mock.calls[0]!.result
    await assertAbsent(userIds, organization?.id)
    console.log('Fixture app-close control: ownedUsers=2 remainingUsers=0 remainingOrganizations=0 '
      + 'primaryCauseRetained=true')
  } finally {
    userCreate.mock.restore(); organizationCreate.mock.restore(); close.mock.restore(); disconnected.mock.restore()
    await app.close(); await prisma.$disconnect()
  }
})

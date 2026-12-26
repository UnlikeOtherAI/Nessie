import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

type Field = { name: string; kind: string }
type WithDataModel = { _runtimeDataModel: { models: Record<string, { fields: Field[] }> } }

/**
 * Prisma 6 rebuilt the model's whole field map, one object copy per field, each time a call such as
 * `prisma.organization.findUnique` was looked up. Organization has over 200 fields, so one lookup
 * took 1.8 ms of CPU and realtime delivery alone kept the API's only thread busy. The patch in
 * api/patches keeps one map per model; this fails when an upgrade drops it.
 */
test('a delegate lookup reads the model fields once per model, not once per call', () => {
  const prisma = new PrismaClient()
  const model = (prisma as unknown as WithDataModel)._runtimeDataModel.models.Organization!
  let reads = 0
  model.fields = new Proxy(model.fields, {
    get: (fields, key, receiver) => {
      if (typeof key === 'string' && /^\d+$/u.test(key)) reads += 1
      return Reflect.get(fields, key, receiver) as unknown
    },
  })

  assert.equal(typeof prisma.organization.findUnique, 'function')
  assert.ok(reads > 0, 'the first lookup reads the model')
  reads = 0
  for (let index = 0; index < 100; index += 1) void prisma.organization.findUnique
  assert.equal(reads, 0)
})

test('relations of one record can still be read through the call', () => {
  const prisma = new PrismaClient()
  // Nothing runs: a Prisma call starts only when it is awaited.
  const organization = prisma.organization.findUnique({ where: { id: '00000000-0000-0000-0000-000000000000' } })
  assert.equal(typeof organization.projects, 'function')
  assert.equal(typeof prisma.team.findFirst().project, 'function')
  assert.equal('name' in organization, false)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { disconnectExecutorPersonalProfile } from '../src/services/executor-personal-delegation.js'

const config = loadConfig({ argv: [], env: {} })
const input = { executorId: '00000000-0000-4000-8000-000000000001', connectionEpoch: '3',
  profileId: '00000000-0000-4000-8000-000000000002', organizationId: '00000000-0000-4000-8000-000000000003',
  teamId: '00000000-0000-4000-8000-000000000004',
  serverOrigin: 'http://127.0.0.1:5454', expectedServerOrigin: 'http://127.0.0.1:5454' }
const fixture = () => {
  let row: { id: string; organizationId: string; teamId: string; serverOrigin: string;
    revokedAt: Date | null; receiptOnlyAt: Date | null } | null = { ...input, id: 'retained-delegation',
      revokedAt: null, receiptOnlyAt: null }
  let writes = 0
  let hostRevokedAt: Date | null = null
  // Exact service projection only; route signature/current-parent authorization
  // remains in the existing executor daemon control tests and integration gate.
  const prisma = { executorPersonalInferenceDelegation: {
    findUnique: async (request: { where: { executorId_profileId: { executorId: string; profileId: string } } }) => {
      assert.deepEqual(request.where.executorId_profileId, { executorId: input.executorId, profileId: input.profileId })
      return row
    },
    update: async (request: { where: { id: string }; data: { revokedAt: Date; receiptOnlyAt: Date } }) => {
      assert.equal(request.where.id, 'retained-delegation')
      assert.ok(row)
      row = { ...row, ...request.data }; writes += 1
      return row
    },
  }, localInferenceHost: { updateMany: async (request: {
    where: Record<string, unknown>; data: { revokedAt: Date; lastSeenAt: null }
  }) => {
    assert.deepEqual(request.where, { executorId: input.executorId, personalProfileId: input.profileId,
      organizationId: input.organizationId, personalTeamId: input.teamId,
      personalDelegationId: 'retained-delegation', role: 'chatgpt', revokedAt: null })
    assert.equal(request.data.lastSeenAt, null)
    hostRevokedAt ??= request.data.revokedAt
    return { count: 1 }
  } } } as unknown as PrismaClient
  return { prisma, row: () => row, writes: () => writes, hostRevokedAt: () => hostRevokedAt,
    mutate: (patch: Partial<NonNullable<typeof row>>) => { if (row) row = { ...row, ...patch } },
    remove: () => { row = null } }
}

test('disconnect permanently fences work and retains historical receipt identity, idempotently', async () => {
  const f = fixture()
  assert.deepEqual(await disconnectExecutorPersonalProfile(f.prisma, config, input), { disconnected: true })
  const first = f.row()
  assert.ok(first?.revokedAt)
  assert.equal(first.receiptOnlyAt, first.revokedAt)
  assert.equal(f.hostRevokedAt(), first.revokedAt)
  await disconnectExecutorPersonalProfile(f.prisma, config, input)
  assert.equal(f.row()?.revokedAt, first.revokedAt)
  assert.equal(f.row()?.receiptOnlyAt, first.receiptOnlyAt)
  assert.equal(f.hostRevokedAt(), first.revokedAt)
  assert.equal(f.writes(), 2)
})

for (const key of ['organizationId', 'teamId', 'serverOrigin'] as const) {
  test(`disconnect cannot adopt a foreign retained ${key}`, async () => {
    const f = fixture()
    f.mutate({ [key]: key === 'serverOrigin' ? 'https://another.example' : 'another-namespace' })
    await assert.rejects(disconnectExecutorPersonalProfile(f.prisma, config, input), /SCOPE_MISMATCH/u)
    assert.equal(f.writes(), 0)
    assert.equal(f.hostRevokedAt(), null)
  })
}

test('disconnect does not create a new delegation when preparation never completed', async () => {
  const f = fixture(); f.remove()
  assert.deepEqual(await disconnectExecutorPersonalProfile(f.prisma, config, input), { disconnected: true })
  assert.equal(f.writes(), 0)
})

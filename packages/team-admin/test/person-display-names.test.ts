import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { readPersonDisplayNames } from '../src/person-display-names.js'

const identity = { subject: 'reader', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 }
const fake = (externalOrgId: string | null) => {
  let profiles = 0
  const prisma = { organization: { findUnique: async () => ({ externalOrgId }) },
    user: { findMany: async () => { profiles += 1; return [{ id: 'person', displayName: 'Local name' }] } },
  } as unknown as PrismaClient
  return { prisma, profiles: () => profiles }
}

test('a bound organisation never reads mirrored names or substitutes backend authority', async () => {
  const f = fake('uoa-org')
  let reads = 0
  const readUoa = async (_prisma: PrismaClient, input: Parameters<typeof readPersonDisplayNames>[1]) => {
    reads += 1
    assert.deepEqual(input.userIds, ['person'])
    return new Map([['person', { subject: 'person-sub', displayName: 'Current UOA name', avatarUrl: '',
      role: 'MEMBER', status: 'ACTIVE' }]])
  }
  const input = { organizationId: 'org', teamId: 'team', userIds: ['person', 'person'], identity }
  assert.equal((await readPersonDisplayNames(f.prisma, input, { readUoa })).get('person'), 'Current UOA name')
  assert.equal((await readPersonDisplayNames(f.prisma, { ...input, identity: undefined }, { readUoa })).size, 0)
  assert.equal((await readPersonDisplayNames(f.prisma, { ...input, teamId: null }, { readUoa })).size, 0)
  assert.equal(f.profiles(), 0)
  assert.equal(reads, 1)
})

test('an unbound install reads its authoritative local names; an empty reference set reads nothing', async () => {
  const f = fake(null)
  assert.equal((await readPersonDisplayNames(f.prisma, { organizationId: 'org', userIds: [] })).size, 0)
  assert.equal(f.profiles(), 0)
  assert.equal((await readPersonDisplayNames(f.prisma, { organizationId: 'org', userIds: ['person'] })).get('person'),
    'Local name')
  assert.equal(f.profiles(), 1)
})

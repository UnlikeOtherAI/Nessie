import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, type HumanAuthorityAdmissionDb } from '../src/uoa-human-admission.js'

test('read-only admission checks every reader in two set reads and observes a racing revocation', async () => {
  const scopes = Array.from({ length: 100 }, (_, index) => ({ organizationId: 'org', teamId: 'team', userId: `u${index}` }))
  for (const size of [1, 25, 100]) {
    let reads = 0
    let revoke = false
    const prisma = { $queryRaw: async () => {
      reads++
      return scopes.slice(0, size).map((_, ordinal) => ({ ordinal,
        organization: { externalOrgId: null }, principal: { uoaSub: null, tokenVersion: 0 },
        team: { id: 'team', externalOrgId: null, externalTeamId: null, systemManaged: false },
        member: !(revoke && reads % 2 === 0 && ordinal === 0), custody: null,
      }))
    } } as unknown as PrismaClient
    const admission = createUoaHumanAdmission(prisma as HumanAuthorityAdmissionDb, { uoaConfigured: false })
    assert.deepEqual((await admission.readMany!(scopes.slice(0, size))).map(result => result.status),
      Array(size).fill('allowed'))
    assert.equal(reads, 2, `${size} owners use two source reads, including the final recheck`)
    revoke = true
    const denied = await admission.readMany!(scopes.slice(0, size))
    assert.equal(reads, 4)
    assert.equal(denied[0]?.status, 'denied')
    assert.ok(denied.slice(1).every(result => result.status === 'allowed'))
  }
})

test('standing alternatives stop at the first allow while the captured host original remains required', async () => {
  const scopes = Array.from({ length: 100 }, (_, index) => ({ organizationId: 'org', teamId: 'team', userId: `u${index}` }))
  let reads = 0
  const prisma = { $queryRaw: async () => {
    reads++
    return scopes.map((_, ordinal) => ({ ordinal, organization: { externalOrgId: null },
      principal: { uoaSub: null, tokenVersion: 0 },
      team: { id: 'team', externalOrgId: null, externalTeamId: null, systemManaged: false },
      member: true, custody: null,
    }))
  } } as unknown as HumanAuthorityAdmissionDb
  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const results = await admission.readMany!(scopes, { alternatives: [[...scopes.keys()]], required: [99] })
  assert.equal(reads, 2, 'all candidates are sourced and finally rechecked together')
  assert.deepEqual(results.flatMap((result, index) => result.status === 'allowed' ? [index] : []), [0, 99])
})

import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { resolveLocalUserIdsByUoaSub } from '../src/roster-local-identity.js'

test('live UOA subjects resolve through organization principals, never membership copies', async () => {
  let query: unknown
  const prisma = {
    organizationPrincipal: {
      findMany: async (input: unknown) => {
        query = input
        return [
          { userId: 'principal-one', uoaSub: 'subject-one' },
          { userId: 'principal-two', uoaSub: 'subject-two' },
        ]
      },
    },
    user: {
      findMany: async () => { throw new Error('profile lookup is not the identity boundary') },
    },
  } as unknown as PrismaClient

  assert.deepEqual(await resolveLocalUserIdsByUoaSub(prisma, 'org-one', [
    'subject-one', 'subject-one', 'subject-two', '',
  ]), new Map([
    ['subject-one', 'principal-one'],
    ['subject-two', 'principal-two'],
  ]))
  assert.deepEqual(query, {
    where: { organizationId: 'org-one', uoaSub: { in: ['subject-one', 'subject-two'] } },
    select: { userId: true, uoaSub: true },
  })
})

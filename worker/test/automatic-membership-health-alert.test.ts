import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { alertAutomaticMembershipHealth } from '../src/control/automatic-membership/health-alert.js'

test('a rejected rule alerts its stable original author without a copied admin roster or label', async () => {
  let recorded: { data: unknown[]; skipDuplicates: boolean } | null = null
  const prisma = {
    organizationMember: { findMany: async () => { throw new Error('Local membership cannot choose recipients') } },
    user: { findUnique: async ({ where }: { where: { uoaSub: string } }) => {
      assert.equal(where.uoaSub, 'original-author')
      return { id: 'author-reference' }
    } },
    userAlert: { createMany: async (input: { data: unknown[]; skipDuplicates: boolean }) => {
      recorded = input
      return { count: 1 }
    } },
  } as unknown as PrismaClient
  const created = await alertAutomaticMembershipHealth(prisma, {
    healthRevision: 7, organizationId: 'organization-1', ruleId: 'rule-1', teamId: 'team-1',
    authorizedByUoaSub: 'original-author', reason: 'The original authorization needs renewal.',
  })
  assert.equal(created, 1)
  assert.deepEqual(recorded, { skipDuplicates: true, data: [{
    automaticMembershipRuleId: 'rule-1', eventKey: 'automatic-membership:rule:rule-1:7',
    kind: 'automatic_membership_health', organizationId: 'organization-1', userId: 'author-reference',
    metadata: { reason: 'The original authorization needs renewal.', ruleId: 'rule-1', teamId: 'team-1' },
  }] })
})

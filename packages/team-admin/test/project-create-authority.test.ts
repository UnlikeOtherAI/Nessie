import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { createProjectForUser, ProjectValidationError } from '../src/project-structure.js'

test('project creation refuses malformed bound teams before reading local memberships', async () => {
  let localMembershipReads = 0
  const prisma = {
    team: { findFirst: async () => ({ id: 'team', externalOrgId: 'uoa-org', externalTeamId: null,
      project: { organization: { externalOrgId: null } } }) },
    teamMember: { findUnique: async () => { localMembershipReads += 1; return { id: 'membership' } } },
    organizationMember: { findUnique: async () => { localMembershipReads += 1; return { role: 'owner' } } },
  } as unknown as PrismaClient

  await assert.rejects(createProjectForUser(prisma, {
    name: 'A project', organizationId: 'org', selectedTeamId: 'team', teamId: 'team', userId: 'user',
  }), error => error instanceof ProjectValidationError && error.message === 'Team authority is unavailable')
  assert.equal(localMembershipReads, 0)
})

test('project creation refuses local membership fallback on a configured UOA deployment', async () => {
  let localMembershipReads = 0
  const prisma = {
    team: { findFirst: async () => ({ id: 'team', externalOrgId: null, externalTeamId: null,
      project: { organization: { externalOrgId: null } } }) },
    teamMember: { findUnique: async () => { localMembershipReads += 1; return { id: 'membership' } } },
    organizationMember: { findUnique: async () => { localMembershipReads += 1; return { role: 'owner' } } },
  } as unknown as PrismaClient

  await assert.rejects(createProjectForUser(prisma, {
    name: 'A project', organizationId: 'org', selectedTeamId: 'team', teamId: 'team', userId: 'user',
    entitlementDeps: { uoaConfigured: true },
  }), error => error instanceof ProjectValidationError && error.message === 'Team authority is unavailable')
  assert.equal(localMembershipReads, 0)
})

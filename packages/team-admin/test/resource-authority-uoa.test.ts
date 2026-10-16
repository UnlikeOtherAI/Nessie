import assert from 'node:assert/strict'
import test from 'node:test'

import type { ProjectAccessReader } from '../src/project-structure.js'
import { canMemberEditProjectBoards } from '../src/resource-authority.js'

const prisma = (input: { projectMembers: number }) => {
  let organizationMembershipReads = 0
  const projectWhere: unknown[] = []
  const db = {
    organizationMember: { findUnique: async () => {
      organizationMembershipReads += 1
      return null
    } },
    project: { count: async (args: { where: unknown }) => {
      projectWhere.push(args.where)
      return 1
    } },
    projectMember: { count: async () => input.projectMembers },
  } as unknown as ProjectAccessReader
  return { db, organizationMembershipReads: () => organizationMembershipReads, projectWhere }
}

test('request-admitted live UOA organization admins do not depend on a copied local organization member', async () => {
  const fixture = prisma({ projectMembers: 0 })
  assert.equal(await canMemberEditProjectBoards(fixture.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    isOrganizationAdmin: true,
  }), true)
  assert.equal(fixture.organizationMembershipReads(), 0)
  assert.equal(fixture.projectWhere.length, 1)
  assert.deepEqual(fixture.projectWhere[0], {
    id: 'project', organizationId: 'org', deletedAt: null,
    AND: [{ OR: [
      { teamId: 'selected-team' },
      { teamId: null, teams: { some: { id: 'selected-team' } } },
    ] }],
  })
})

test('request-admitted live UOA members use product project membership without a local identity row', async () => {
  const fixture = prisma({ projectMembers: 1 })
  assert.equal(await canMemberEditProjectBoards(fixture.db, {
    organizationId: 'org', userId: 'member', projectId: 'project', teamId: 'selected-team',
    isOrganizationAdmin: false,
  }), true)
  assert.equal(fixture.organizationMembershipReads(), 0)
})


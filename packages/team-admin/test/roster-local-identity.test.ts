import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { resolveLocalUserIdsByUoaSub } from '../src/roster-local-identity.js'
import { adjustFilteredRosterMeta } from '../src/uoa-org-roster.js'
import { parseUoaRosterPermissions } from '../src/uoa-roster-response.js'

test('resolveLocalUserIdsByUoaSub matches org-scoped OrganizationMember OR ProductAccountLink rows', async () => {
  const captured: Array<{ where: unknown; select: unknown }> = []
  const prisma = {
    user: {
      findMany: async (args: { where: unknown; select: unknown }) => {
        captured.push(args)
        return [
          { id: 'local-owner-id', uoaSub: 'uoa_owner' },
          { id: 'local-member-id', uoaSub: 'uoa_new_member' },
        ]
      },
    },
  } as unknown as PrismaClient

  const resolved = await resolveLocalUserIdsByUoaSub(prisma, 'org-1', [
    'uoa_owner',
    'uoa_new_member',
    'uoa_new_member',
    '',
  ])

  assert.equal(captured.length, 1)
  assert.deepEqual(captured[0], {
    where: {
      uoaSub: { in: ['uoa_owner', 'uoa_new_member'] },
      OR: [
        { organizationMembers: { some: { organizationId: 'org-1' } } },
        { productAccountLinks: { some: { organizationId: 'org-1' } } },
      ],
    },
    select: { id: true, uoaSub: true },
  })
  assert.equal(resolved.get('uoa_owner'), 'local-owner-id')
  assert.equal(resolved.get('uoa_new_member'), 'local-member-id')
})

test('adjustFilteredRosterMeta reconciles total when guests are filtered from a roster page', () => {
  assert.deepEqual(
    adjustFilteredRosterMeta({ hasMore: false, nextCursor: null, prevCursor: null, total: 3 }, 3, 2),
    { hasMore: false, nextCursor: null, prevCursor: null, total: 2 },
  )
  assert.deepEqual(
    adjustFilteredRosterMeta({ hasMore: true, nextCursor: 'next-1', prevCursor: null, total: 10 }, 3, 2),
    { hasMore: true, nextCursor: 'next-1', prevCursor: null, total: 9 },
  )
  assert.deepEqual(
    adjustFilteredRosterMeta({ hasMore: false, nextCursor: null, prevCursor: null, total: 2 }, 2, 2),
    { hasMore: false, nextCursor: null, prevCursor: null, total: 2 },
  )
})

test('parseUoaRosterPermissions excludes guest from editable team and org role options', () => {
  const permissions = parseUoaRosterPermissions({
    permissions: {
      addMember: true,
      changeMemberRole: true,
      removeMember: true,
      viewMemberEmail: true,
      teamRoleOptions: ['admin', 'member', 'guest', ' Guest '],
      orgRoleOptions: ['owner', 'admin', 'member', 'guest'],
    },
  })

  assert.deepEqual(permissions.teamRoleOptions, ['admin', 'member'])
  assert.deepEqual(permissions.orgRoleOptions, ['admin', 'member'])
})

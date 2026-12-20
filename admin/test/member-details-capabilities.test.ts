import assert from 'node:assert/strict'
import test from 'node:test'

import type { MemberRosterPermissions } from '@nessie/schemas'

import { memberDetailsCapabilities } from '../src/components/features/settings/member-details-capabilities.js'

const adminPermissions: MemberRosterPermissions = {
  addMember: true,
  changeMemberRole: true,
  deactivateMember: true,
  reactivateMember: true,
  removeMember: true,
  teamRoleOptions: ['admin', 'member'],
  viewMemberEmail: true,
}

test('a team owner or organisation owner can never have their role edited, be removed, or be deactivated', () => {
  for (const owner of [
    { orgRole: 'owner', status: 'ACTIVE', teamRole: 'owner' },
    { orgRole: 'member', status: 'ACTIVE', teamRole: 'owner' },
    { orgRole: 'owner', status: 'ACTIVE', teamRole: 'admin' },
    { orgRole: 'owner', status: 'DEACTIVATED', teamRole: 'member' },
  ]) {
    const caps = memberDetailsCapabilities({
      member: owner,
      permissions: adminPermissions,
      roleOptionsLength: 2,
    })
    assert.deepEqual(caps, {
      canChangeRole: false,
      canRemove: false,
      canToggleActivation: false,
      isOwner: true,
    })
  }
})

test('a non-owner member keeps role change, team removal, and activation actions when permitted', () => {
  const active = memberDetailsCapabilities({
    member: { orgRole: 'member', status: 'ACTIVE', teamRole: 'member' },
    permissions: adminPermissions,
    roleOptionsLength: 2,
  })
  assert.deepEqual(active, {
    canChangeRole: true,
    canRemove: true,
    canToggleActivation: true,
    isOwner: false,
  })

  const restricted = memberDetailsCapabilities({
    member: { orgRole: 'admin', status: 'ACTIVE', teamRole: 'admin' },
    permissions: { ...adminPermissions, changeMemberRole: false, removeMember: false, deactivateMember: false },
    roleOptionsLength: 2,
  })
  assert.deepEqual(restricted, {
    canChangeRole: false,
    canRemove: false,
    canToggleActivation: false,
    isOwner: false,
  })
})

import assert from 'node:assert/strict'

/** Current local facts for protocol-only tests; bound authority is covered by real custody/PG tests. */
export const localOAuthStanding = (organizationId: string, userId: string, teamId: string) => ({
  organization: { findUnique: async (args: { where: { id: string } }) => {
    assert.equal(args.where.id, organizationId)
    return { id: organizationId, externalOrgId: null }
  } },
  user: { findUnique: async (args: { where: { id: string } }) => {
    assert.equal(args.where.id, userId)
    return { id: userId, uoaSub: null }
  } },
  organizationMember: {
    findUnique: async () => ({ id: 'local-member', role: 'owner', deactivatedAt: null }),
    findFirst: async () => ({ id: 'local-member', role: 'owner', deactivatedAt: null }),
  },
  team: {
    findFirst: async (args: { where: { id: string } }) => {
      assert.equal(args.where.id, teamId)
      return { id: teamId, externalOrgId: null, externalTeamId: null, systemManaged: false }
    },
    findMany: async () => [{ id: teamId }],
  },
  teamMember: { findUnique: async () => ({ id: 'local-team-member' }), findMany: async () => [{ teamId }] },
  channelMember: { findMany: async () => [] },
  guestSetup: { count: async () => 0 },
  projectMember: { findMany: async () => [] },
  project: { findMany: async () => [] },
  channel: { findMany: async () => [] },
})

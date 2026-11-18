import { parseOrganizationId, parseProjectId, parseTeamId, parseUserId, type MeResponse } from '@nessie/schemas'

export const ID = '10000000-0000-4000-8000-000000000001'
export const makeMe = (role = 'owner', organizationWide = false): MeResponse => ({
  user: { id: parseUserId(ID), email: 'reader@example.test', displayName: 'Fixture reader',
    roleIds: [role], superAdmin: false, safeguardingReviewer: false, preferences: {} },
  context: { organizationId: parseOrganizationId(ID), projectId: parseProjectId(ID),
    teamId: parseTeamId(ID), teamInterface: 'work', supervised: false, outsideApp: false, bootstrapMode: false },
  session: { sessionId: ID, issuedAt: '2026-10-15T12:00:00.000Z', expiresAt: '2050-01-01T00:00:00.000Z',
    interface: 'work' },
  auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  memberships: [{ organizationId: parseOrganizationId(ID), role, projects: [{ projectId: parseProjectId(ID),
    teams: [{ teamId: parseTeamId(ID), organizationWide, interface: 'work' }] }] }],
})

export const project = {
  id: ID, organizationId: ID, name: 'Previously entitled project', description: null, visibility: 'protected',
  avatarEmoji: null, avatarAttachmentId: null, memberCount: 1, createdAt: '2026-10-15T12:00:00.000Z',
}

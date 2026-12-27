const uuid = (serial: number) => `a2000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
export const PERSON = uuid(1)
export const TEAM = uuid(2)
export const SPACE = uuid(3)
export const INLINE_IMAGE = uuid(4)
export const PAGE = uuid(5)
export const STALLED_PAGE = uuid(6)
export const BROKEN_IMAGE = uuid(7)
export const OWNER_PAGE = uuid(8)
export const GRANTEE = uuid(9)
export const GRANT = uuid(10)
export const TITLE = 'Workshop schedule'
export const SHARER = 'Alex Rivera'
export const ORGANIZATION = 'Harbour Studio'
export const TEAM_NAME = 'Workshop'
export const API_ORIGIN = 'https://api.nessie.works'
// The API uses 'organization' for all people in the selected team. 'team' includes channel agents.
export const teamAccess = { mode: 'space', spaceId: SPACE, spaceName: TEAM_NAME, visibility: 'organization',
  memberUserCount: 0, memberAgentCount: 0, writeRestricted: false, canManageAccess: true } as const
export const NOW = '2026-11-21T10:00:00.000Z'

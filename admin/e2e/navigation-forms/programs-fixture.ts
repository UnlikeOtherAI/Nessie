/**
 * Controlled answers for the Programs journey (`pair-agent.mjs`): the list a
 * returning person has, the request ChatGPT sends the browser here with, and
 * a session that names its account and teams the way a real one does.
 *
 * Query switches, read once when the fixture loads:
 * - `programs=returning` lists three programs; without it the list is empty,
 *   which is the first-time state.
 * - `authorize=<anything>` is answered with `OAUTH_REQUEST`.
 */
const id = (suffix: number) => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`

const ROWS = [
  { createdAt: '2026-11-02T09:00:00Z', expiresAt: '2027-01-31T09:00:00Z', id: id(7001), label: 'ChatGPT',
    lastUsedAt: '2026-11-11T16:20:00Z', revokedAt: null,
    scopes: ['boards_read', 'boards_write', 'documents_read', 'documents_write'],
    teams: [{ id: id(902), name: 'Product' }, { id: id(904), name: 'Design' }] },
  { createdAt: '2026-10-20T09:00:00Z', expiresAt: '2027-01-18T09:00:00Z', id: id(7002), label: 'Claude Code',
    lastUsedAt: '2026-11-12T08:05:00Z', revokedAt: null,
    scopes: ['boards_read', 'boards_write', 'documents_read'], teams: [{ id: id(902), name: 'Product' }] },
  { createdAt: '2026-09-01T09:00:00Z', expiresAt: '2026-11-30T09:00:00Z', id: id(7003), label: 'Codex',
    lastUsedAt: '2026-09-14T11:00:00Z', revokedAt: '2026-10-01T09:00:00Z',
    scopes: ['boards_read'], teams: [{ id: id(902), name: 'Product' }] },
]

export const programCredentials = (search: string) =>
  new URLSearchParams(search).get('programs') === 'returning' ? ROWS : []

export const OAUTH_REQUEST = {
  clientName: 'ChatGPT',
  credentialExpiresAt: '2027-02-10T10:00:00Z',
  redirectHost: 'chatgpt.com',
  requestedScopes: ['boards_read', 'boards_write', 'documents_read', 'documents_write', 'clients_read', 'clients_send'],
}

/** The account and teams the decision names: the current team, and one more in the same organisation. */
export const programsIdentity = {
  memberships: [{
    organizationId: id(902), organizationName: 'UnlikeOtherAI',
    projects: [
      { projectId: id(802), projectName: 'Nessie', teams: [{ teamId: id(903), teamName: 'Product' }] },
      { projectId: id(803), projectName: 'Website', teams: [{ teamId: id(905), teamName: 'Design' }] },
    ],
  }],
  user: { displayName: 'Ada Lovelace' },
}

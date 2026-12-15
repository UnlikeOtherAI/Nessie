import assert from 'node:assert/strict'
import test from 'node:test'
import { listOpenChannelMentionCandidates } from '../src/user-alerts.js'

test('local open-channel candidates stay inside the selected team and exclude SSO profile rows', async () => {
  const queries: unknown[] = []
  const prisma = { organizationMember: { findMany: async (query: unknown) => {
    queries.push(query)
    return [{ user: { id: 'local-person', displayName: 'Local name' } }]
  } } } as unknown as Parameters<typeof listOpenChannelMentionCandidates>[0]
  assert.deepEqual(await listOpenChannelMentionCandidates(prisma, { organizationId: 'org',teamId: 'team',
    type: 'standard',visibility: 'public' }),[{ userId: 'local-person',displayName: 'Local name' }])
  assert.deepEqual(queries,[{ where: { organizationId: 'org',deactivatedAt: null,
    user: { uoaSub: null,teamMembers: { some: { teamId: 'team' } } } },
  select: { user: { select: { id: true,displayName: true } } } }])
  assert.deepEqual(await listOpenChannelMentionCandidates(prisma, { organizationId: 'org',
    type: 'standard',visibility: 'public' }),[])
  assert.equal(queries.length,1)
})

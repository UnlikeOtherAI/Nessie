import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { AuthorizedActionContext, TeamMemberRecord } from '@nessie/schemas'
import { fundingDisplayNames } from '../src/services/agent-funding-presentation.js'
import { uoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { rememberUoaTeamDirectory } from '../src/services/uoa-directory-cache.js'

test('funding attribution maps local team references to UOA directory ids and reads the supplier identity', async (t) => {
  const userId = randomUUID()
  const localTeamId = randomUUID()
  const externalOrgId = 'uoa-org-funding'
  const externalTeamId = 'uoa-team-funding'
  rememberUoaTeamDirectory(userId, {
    entries: [{ organizationId: externalOrgId, teamId: externalTeamId, label: 'FullSend' }],
    pendingInvites: [],
  })
  const list = uoaIdentityDirectory.list
  uoaIdentityDirectory.list = async () => [
    { uoaSub: 'supplier-subject', displayName: 'Connection Supplier' } as TeamMemberRecord,
    { uoaSub: 'viewer-subject', displayName: 'Viewer' } as TeamMemberRecord,
  ]
  t.after(() => { uoaIdentityDirectory.list = list })
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId }) },
    user: { findUnique: async () => ({ uoaSub: 'supplier-subject' }) },
    team: { findFirst: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, localTeamId)
      return { externalTeamId }
    } },
  }
  const actor = { actor: { actorType: 'user', actorId: userId },
    tenant: { organizationId: randomUUID() }, actionContext: {
      uoaIdentity: { subject: 'viewer-subject', organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1 },
    } } as AuthorizedActionContext
  assert.deepEqual(await fundingDisplayNames(prisma as never, actor, {
    supplierUserId: randomUUID(), teamId: localTeamId,
  }), { fundingTeamName: 'FullSend', fundingOwnerName: 'Connection Supplier' })
})

import assert from 'node:assert/strict'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

/** The selecting editor and requesting run are the same actual local member in wire/receipt tests. */
export const localInferenceHumanFixture = (organizationId: string, teamId: string, userId: string) => ({
  actor: AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: 'local-inference-original' } }),
  delegates: {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, userId)
      return { id: userId, uoaSub: null, tokenVersion: 0 }
    } },
    team: { findFirst: async ({ where }: { where: { id: string; project: { organizationId: string } } }) => {
      assert.equal(where.id, teamId); assert.equal(where.project.organizationId, organizationId)
      return { id: teamId, externalOrgId: null, externalTeamId: null, systemManaged: false }
    } },
    organizationMember: { findFirst: async ({ where }: { where: { organizationId: string; userId: string } }) => {
      assert.equal(where.organizationId, organizationId); assert.equal(where.userId, userId)
      return { id: 'active-local-editor-membership', role: 'member', status: 'ACTIVE' }
    } },
  },
})

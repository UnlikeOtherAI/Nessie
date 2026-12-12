import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureClientsReplyBillingOrigin } from '../src/control/clients-reply-billing.js'

test('a standing delegation captures its exact selected team and real issuer epoch, never last-seen team metadata', async () => {
  const input = { organizationId: randomUUID(), teamId: randomUUID(), grantorUserId: randomUUID() }
  let epoch: number | null = 7
  let status = 'linked'
  let teamOrg = 'exact-org'
  const client = {
    organization: { findUnique: async () => ({ externalOrgId: 'exact-org' }) },
    team: { findFirst: async () => ({ externalOrgId: teamOrg, externalTeamId: 'selected-team' }) },
    productAccountLink: { findUnique: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { organizationId_userId_productSlug: {
        organizationId: input.organizationId, userId: input.grantorUserId, productSlug: 'nessie',
      } })
      return { status, uoaSub: 'real-manager-subject', uoaTokenVersion: epoch,
        activeTeamId: 'unrelated-last-seen-team' }
    } },
  }
  const capture = () => captureClientsReplyBillingOrigin(client as never, input)
  assert.deepEqual(await capture(), { userId: input.grantorUserId, uoaIdentity: {
    subject: 'real-manager-subject', organizationId: 'exact-org', teamId: 'selected-team', tokenVersion: 7,
  } })
  epoch = null
  assert.equal(await capture(), null, 'missing issuer epoch cannot be invented')
  epoch = 7
  status = 'revoked'
  assert.equal(await capture(), null)
  status = 'linked'
  teamOrg = 'other-org'
  assert.equal(await capture(), null)
})

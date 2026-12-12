import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { captureWebsiteHumanAuthority } from '../src/services/comms/website-chat/consenting-authority.js'

const id = '00000000-0000-4000-8000-000000000001'
const proof = { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 7,
  assuranceCredentialId: id }
const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'consent', uoaIdentity: proof } })
const db = { organization: { findUnique: async () => ({ externalOrgId: 'org' }) } } as unknown as Prisma.TransactionClient
const input = { organizationId: id, teamId: id, actorUserId: id }

test('website consent requires the exact prepared human and stores only stable original proof references', async () => {
  const decision = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, organizationId: id, organizationRole: 'member',
      teamIds: [id], teamRoles: { team: 'member' }, userId: id } }
  const admission = Object.assign(async () => decision, {
    prepare: async () => ({ decision, receipt: {} as HumanAuthorityReceipt }), consume: async () => decision,
  }) as HumanAuthorityAdmission
  const carried = (await prepareActorHumanAuthority(admission, actor)).actorContext!
  assert.deepEqual(await captureWebsiteHumanAuthority(db, { ...input, actorContext: carried }), proof)
  for (const candidate of [actor, JSON.parse(JSON.stringify(carried)),
    { ...carried, tenant: { ...carried.tenant, teamId: '00000000-0000-4000-8000-000000000002' } }]) {
    await assert.rejects(captureWebsiteHumanAuthority(db, { ...input, actorContext: candidate }),
      { code: 'WEBSITE_CHAT_AUTHORIZATION' })
  }
  await assert.rejects(captureWebsiteHumanAuthority(db, { ...input,
    actorUserId: '00000000-0000-4000-8000-000000000002', actorContext: carried }),
  { code: 'WEBSITE_CHAT_AUTHORIZATION' })
})

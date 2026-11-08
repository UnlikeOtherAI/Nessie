import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executeRetainedImportTool } from '../src/retained-import-tools.js'

const id = '11111111-1111-4111-8111-111111111111'
const actor = { actor: { actorId: id, actorType: 'user' }, actionContext: {},
  tenant: { organizationId: id, projectId: id, teamId: id } } as AuthorizedActionContext
const prisma = new Proxy({}, { get: () => { throw new Error('database must not be called before admission') } }) as PrismaClient

test('real retained dispatcher refuses approval, unadmitted reads and injected authority', async () => {
  for (const name of ['approveRetainedIssuerEnrollment', 'verification', 'consent.commit', 'lease.check']) {
    const denied = await executeRetainedImportTool({ prisma, actor, humanAuthority: undefined, name, args: {} })
    assert.equal(denied.ok, false)
  }
  const result = await executeRetainedImportTool({ prisma, actor, humanAuthority: undefined,
    name: 'retained_import_issuers_list', args: { executorId: id } })
  assert.ok(!result.ok)
  assert.equal(result.error, 'RETAINED_TOOL_ADMISSION_REQUIRED')
  const injected = await executeRetainedImportTool({ prisma, actor, humanAuthority: undefined,
    name: 'retained_issuer_enrollment_request', args: { offerId: id, requestId: id, actor, ssoVerification: 'canary' } })
  assert.equal(injected.ok, false)
  assert.ok(!JSON.stringify(injected).includes('canary'))
})

test('same-ID retry and revoke retain exact reconciliation identity while admission is unavailable', async () => {
  for (const [name, args, identity] of [
    ['retained_issuer_enrollment_request', { offerId: id, requestId: id }, 'requestId'],
    ['retained_issuer_enrollment_revoke', { enrollmentId: id }, 'enrollmentId'],
    ['retained_import_grant_revoke', { grantId: id }, 'grantId'],
  ] as const) {
    const input = { prisma, actor, humanAuthority: undefined, name, args }
    const result = await executeRetainedImportTool(input)
    assert.deepEqual(await executeRetainedImportTool(input), result)
    assert.equal(Reflect.get(result, identity), id)
    assert.equal(result.ok, false, 'this is not native consent or successful UOA admission')
  }
})

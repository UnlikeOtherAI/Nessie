import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { recoverSmsInboundFinancialReceipt } from '../src/sms-financial-recovery.js'

test('unfunded incoming receipt retains its original team scope through reassignment and later UOA recovery',
  async () => withSmsNumber(async (f) => {
    await f.prisma.organization.update({ where: { id: f.organizationId }, data: { externalOrgId: `uoa-org-${f.organizationId}` } })
    for (const team of f.teams) await f.prisma.team.update({ where: { id: team.id }, data: {
      externalOrgId: `uoa-org-${f.organizationId}`, externalTeamId: `uoa-team-${team.id}` } })
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'Original team', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id, endedAt: null } })
    const sid = `SM${randomUUID().replaceAll('-', '')}`
    const receipt = await f.prisma.smsReceipt.create({ data: { accountSid: f.number.accountSid,
      messageSid: sid, kind: 'inbound', allocationId: allocation.id, fields: {} } })
    let state: 'uncollected' | 'funded' = 'uncollected'
    const authority = { inboundReceipt: async (resource: string, captured: string, message: string,
      scope: { organizationId: string; teamId: string }) => {
      assert.equal(captured, allocation.id); assert.equal(message, sid)
      assert.equal(scope.organizationId, `uoa-org-${f.organizationId}`)
      assert.equal(scope.teamId, `uoa-team-${f.teams[0]!.id}`)
      const acquisition = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, kind: 'acquire' } })
      assert.equal(resource, acquisition.id)
      return { message_sid: sid, state, consumed_credits: state === 'funded' ? '3' : null,
        uncollected_credits: state === 'uncollected' ? '3' : null }
    } }
    await recoverSmsInboundFinancialReceipt(f.prisma, receipt.id, authority)
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 1,
      teamId: f.teams[1]!.id, name: 'Next team', description: '' })
    await f.prisma.team.update({ where: { id: f.teams[0]!.id }, data: { externalTeamId: 'changed-mapping' } })
    state = 'funded'
    await recoverSmsInboundFinancialReceipt(f.prisma, receipt.id, authority)
    const operation = await f.prisma.smsOperation.findUniqueOrThrow({ where: {
      organizationId_key: { organizationId: f.organizationId, key: receipt.id } } })
    assert.equal(operation.state, 'funded')
    assert.equal(Object.hasOwn(operation.input as object, 'uncollected_credits'), false)
    assert.equal((await f.prisma.smsReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).allocationId, allocation.id)
  }))

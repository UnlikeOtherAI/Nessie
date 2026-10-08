import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { canReadRunExecutorImages } from '../src/services/attachment-access.js'
import { seedTicketPublication } from '../../team-admin/test/ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('executor image staging uses a fresh exact reader proof without inventing a human assertion', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  await s.prisma.runBasisScope.create({ data: { organizationId: s.org.id, runId: s.run.id,
    scopeType: 'agent', scopeId: s.agent.id } })
  const decision = await resolveLiveEntitlementDecision(s.prisma, {
    organizationId: s.org.id, userId: s.user.id, allowStoredIdentity: true,
  })
  assert.equal(decision.status, 'allowed')
  if (decision.status !== 'allowed') throw new Error('Fixture owner is unavailable')
  const reader = { organizationId: s.org.id, userId: s.user.id, teamId: s.team.id,
    runId: s.run.id, uoaIdentity: undefined, liveEntitlements: decision.entitlements }
  assert.equal(await canReadRunExecutorImages(s.prisma, reader), true)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, userId: randomUUID() }), false)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, organizationId: randomUUID() }), false)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, teamId: randomUUID() }), false)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, liveEntitlements: {
    kind: 'uoa', organizationId: s.org.id, userId: s.user.id, organizationRole: 'owner',
    teamIds: [], teamRoles: {},
  } }), false, 'an organization owner proof cannot substitute for selected-team membership')
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  const revoked = await resolveLiveEntitlementDecision(s.prisma, {
    organizationId: s.org.id, userId: s.user.id, allowStoredIdentity: true,
  })
  assert.equal(revoked.status, 'denied')
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, liveEntitlements: { kind: 'denied' } }), false)
})

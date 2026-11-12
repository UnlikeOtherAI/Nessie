import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import { claimAutomaticGrant, renewAutomaticGrant, settleAutomaticGrant }
  from '../../../packages/team-admin/src/automatic-membership-lease.js'
import { deliverAutomaticGrantAudit } from '../../src/control/automatic-membership/audit.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('grant ownership fences stale settlements and audit replay appends once', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Grant receipt fixture' } })
  try {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Fixture' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Fixture' } })
    const domain = await prisma.automaticMembershipDomain.create({ data: {
      organizationId: organization.id, domain: `${randomUUID()}.example.test`, challenge: randomUUID(),
      challengeIssuedAt: new Date(), challengeExpiresAt: new Date(Date.now() + 60_000),
    } })
    const rule = await prisma.automaticMembershipRule.create({ data: {
      domainId: domain.id, teamId: team.id, createdScope: 'organization', authorizedByUoaSub: randomUUID(),
      authorizedTeamId: randomUUID(), authorizedTokenVersion: 1, authorizedAt: new Date(),
    } })
    const subject = randomUUID()
    const raced = await Promise.all([
      claimAutomaticGrant(prisma, rule.id, subject, 'signin'),
      claimAutomaticGrant(prisma, rule.id, subject, 'reconcile'),
    ])
    const first = raced.find(result => 'lease' in result)!
    assert.ok('lease' in first)
    assert.equal(raced.filter(result => 'lease' in result).length, 1)
    await prisma.automaticMembershipGrant.update({ where: { id: first.grantId },
      data: { leaseExpiresAt: new Date(Date.now() - 1000) } })
    const second = await claimAutomaticGrant(prisma, rule.id, subject, 'reconcile')
    assert.ok('lease' in second)
    assert.notEqual(second.lease.leaseToken, first.lease.leaseToken)
    await assert.rejects(renewAutomaticGrant(prisma, first.lease), /lease was lost/)
    const reconciliationId = randomUUID()
    await settleAutomaticGrant(prisma, second.lease, { outcome: 'granted', reconciliationId,
      auditIntent: { authorizedByUoaSub: rule.authorizedByUoaSub, teamId: team.id, source: 'reconcile', uoaSub: subject } })
    await assert.rejects(settleAutomaticGrant(prisma, first.lease, { outcome: 'failed' }), /lease was lost/)
    assert.equal(await prisma.automaticMembershipGrant.count({ where: { reconciliationId, outcome: 'granted' } }), 1)
    const replay = await claimAutomaticGrant(prisma, rule.id, subject, 'signin')
    assert.ok('outcome' in replay)
    assert.equal(replay.outcome, 'replayed_grant')
    const failingAudit = new Proxy(prisma, { get(client, property) {
      if (property === '$transaction') return (work: (tx: Prisma.TransactionClient) => Promise<void>) =>
        client.$transaction(tx => work(new Proxy(tx, { get(transaction, key) {
          if (key === 'auditLog') return { ...transaction.auditLog,
            create: async () => { throw new Error('audit insert failed') } }
          return Reflect.get(transaction, key)
        } })))
      return Reflect.get(client, property)
    } })
    await assert.rejects(deliverAutomaticGrantAudit(failingAudit, first.grantId), /audit insert failed/)
    assert.equal((await prisma.automaticMembershipGrant.findUniqueOrThrow({
      where: { id: first.grantId } })).auditDeliveredAt, null, 'failed delivery rolls back its marker')
    await Promise.all([deliverAutomaticGrantAudit(prisma, first.grantId), deliverAutomaticGrantAudit(prisma, first.grantId)])
    assert.equal(await prisma.auditLog.count({ where: { organizationId: organization.id,
      action: 'organization.automatic_membership.grant_issued' } }), 1)
    assert.ok((await prisma.automaticMembershipGrant.findUniqueOrThrow({ where: { id: first.grantId } })).auditDeliveredAt)
  } finally {
    await prisma.auditLog.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})

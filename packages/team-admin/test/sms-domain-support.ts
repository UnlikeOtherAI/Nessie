import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { SmsActor, SmsDomainDeps } from '../src/sms-domain.js'
import type { SmsSenderAdmission } from '../src/sms-receipt-intake.js'

export const admittedTeamSender = (teamId: string): SmsSenderAdmission => ({
  status: 'admitted', teamId, ownerSubject: null, subject: 'verified-uoa-sender',
  tokenVersion: 1, accessScope: 'team_member',
})

export const withSmsNumber = async (run: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>) => {
  const prisma = new PrismaClient()
  const fixture = await createFixture(prisma)
  try { await run(fixture) } finally {
    const operations = await prisma.smsOperation.findMany({ where: { organizationId: fixture.organizationId },
      select: { id: true } })
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: operations.map((operation) =>
      `sms-financial:${operation.id}`) } } })
    const receipts = await prisma.smsReceipt.findMany(
      { where: { allocation: { numberId: fixture.number.id } }, select: { id: true } })
    for (const item of receipts) await prisma.queueJob.deleteMany(
      { where: { OR: [{ idempotencyKey: { in: [`sms-receipt:${item.id}`, `sms-inbound-financial:${item.id}`] } },
        { idempotencyKey: { startsWith: `sms-inbox-recovery:${item.id}:` } }] } })
    await prisma.smsReceipt.deleteMany({ where: { allocation: { numberId: fixture.number.id } } })
    await prisma.commsConversation.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.smsAllocation.deleteMany({ where: { numberId: fixture.number.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.smsOperation.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'sms_opt_out', scopeId: fixture.number.id } })
    await prisma.smsNumber.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.smsApplication.deleteMany({ where: { businessId: fixture.businessId } })
    await prisma.smsBusiness.delete({ where: { id: fixture.businessId } })
    await prisma.organization.delete({ where: { id: fixture.organizationId } })
    await prisma.$disconnect()
  }
}
const createFixture = async (prisma: PrismaClient) => {
  const organization = await prisma.organization.create({ data: { name: `SMS ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'SMS support' } })
  const teams = await Promise.all(['One', 'Two'].map((name) => prisma.team.create(
    { data: { projectId: project.id, name } })))
  const business = await prisma.smsBusiness.create({ data: { organizationId: organization.id, details: {} } })
  const application = await prisma.smsApplication.create({ data: { businessId: business.id, country: 'GB',
    requirements: {}, fields: {}, issues: [], status: 'approved' } })
  const accountSid = 'AC' + randomUUID().replaceAll('-', '')
  const number = await prisma.smsNumber.create({ data: { organizationId: organization.id, businessId: business.id,
    applicationId: application.id, accountSid, providerSid: 'PN' + randomUUID().replaceAll('-', ''),
    number: '+447700900123', country: 'GB', name: 'SMS fixture', status: 'active',
    routingReady: true, registrationReady: true, serviceSid: 'MG' + randomUUID().replaceAll('-', '') } })
  const actor: SmsActor = { organizationId: organization.id, userId: randomUUID(),
    authorizeAdministration: async () => 'allowed', authorizeTargetTeam: async (id) => teams.some((
      team) => team.id === id) }
  await prisma.smsOperation.create({ data: { organizationId: organization.id, actorUserId: actor.userId,
    numberId: number.id, applicationId: application.id, kind: 'acquire', state: 'succeeded',
    key: randomUUID(), input: {} } })
  const deps: SmsDomainDeps = { prisma, provider: { config: { accountSid, apiKeySid: 'SK' + 'b'.repeat(32),
    apiKeySecret: 'test-only-key', webhookAuthToken: 'test-only-token' }, fetchImpl: async (
      ) => { throw new Error('Unexpected provider call') } },
    quoteAuthority: null, noBundleRequired: async () => false, publicInboundUrl: 'https://api.example.test/sms/inbound',
    attachNumberBilling: async () => {}, endNumberBilling: async () => {},
    publicStatusUrl: 'https://api.example.test/sms/status',
      publicRegulatoryUrl: 'https://api.example.test/sms/regulatory' }
  return { prisma, organizationId: organization.id, businessId: business.id, number, teams, actor, deps }
}

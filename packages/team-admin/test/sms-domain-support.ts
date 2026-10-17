import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { SmsActor, SmsDomainDeps } from '../src/sms-domain.js'

export const withSmsNumber = async (
  run: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>,
  options: { bound?: boolean } = {},
) => {
  const prisma = new PrismaClient()
  const fixture = await createFixture(prisma, options)
  try { await run(fixture) } finally {
    const operations = await prisma.smsOperation.findMany({ where: { organizationId: fixture.organizationId },
      select: { id: true } })
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: operations.map((operation) =>
      `sms-financial:${operation.id}`) } } })
    const receipts = await prisma.smsReceipt.findMany(
      { where: { allocation: { numberId: fixture.number.id } }, select: { id: true } })
    for (const item of receipts) await prisma.queueJob.deleteMany(
      { where: { idempotencyKey: { in: [`sms-receipt:${item.id}`, `sms-inbound-financial:${item.id}`] } } })
    await prisma.smsReceipt.deleteMany({ where: { allocation: { numberId: fixture.number.id } } })
    await prisma.commsConversation.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.smsAllocation.deleteMany({ where: { numberId: fixture.number.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.smsOperation.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.smsOptOut.deleteMany({ where: { numberId: fixture.number.id } })
    await prisma.smsNumber.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.smsApplication.deleteMany({ where: { businessId: fixture.businessId } })
    await prisma.smsBusiness.delete({ where: { id: fixture.businessId } })
    await prisma.organization.delete({ where: { id: fixture.organizationId } })
    await prisma.$disconnect()
  }
}
const createFixture = async (prisma: PrismaClient, options: { bound?: boolean }) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: {
    name: options.bound ? null : `SMS ${suffix}`,
    ...(options.bound ? { externalOrgId: `uoa-org-${suffix}` } : {}),
  } })
  const teams = options.bound
    ? await Promise.all(['One', 'Two'].map(async () => {
      const teamId = randomUUID()
      const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: null } })
      return prisma.team.create({ data: {
        id: teamId,
        externalOrgId: organization.externalOrgId!,
        externalTeamId: `uoa-team-${teamId}`,
        name: null,
        projectId: anchor.id,
      } })
    }))
    : await (async () => {
      const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'SMS support' } })
      return Promise.all(['One', 'Two'].map((name) => prisma.team.create({ data: { projectId: project.id, name } })))
    })()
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
  return { prisma, organizationId: organization.id, externalOrgId: organization.externalOrgId,
    businessId: business.id, number, teams, actor, deps }
}

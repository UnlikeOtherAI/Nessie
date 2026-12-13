import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { PrismaClient } from '@prisma/client'
import { createServerContext, type ServerContext } from '../src/lib/server-context.js'
import { buildApp } from '../src/server.js'
import { issueRefreshToken } from '../src/services/refresh-token-issuance.js'
import { smsProviderFixture } from './sms-provider-fixture.js'
import { createFileService, getStorage } from '@nessie/runtime'
import { resolveCommsSmsRuntime } from '@nessie/team-admin'
import type { SmsNumberBilling, SmsDomainDeps } from '@nessie/team-admin'

/**
 * Real request admission, session registry, permission predicates, routes and PostgreSQL; injected provider only.
 * `configured: false` serves the same data with no provider runtime, as a server without the Twilio settings.
 */
export const createSmsApiFixture = async ({ configured = true }: { configured?: boolean } = {}) => {
  if (!process.env.DATABASE_URL) throw new Error('SMS API fixture requires its dedicated migrated DATABASE_URL')
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL })
  try {
    return await seedSmsApiFixture(createServerContext({ prisma }), configured)
  } catch (error) {
    await prisma.$disconnect()
    throw error
  }
}

const seedSmsApiFixture = async (context: ServerContext, configured: boolean) => {
  const { prisma } = context
  const suffix = randomUUID()
  const [organization, owner, member] = await Promise.all([
    prisma.organization.create({ data: { name: `SMS API fixture ${suffix}` } }),
    prisma.user.create({ data: { email: `sms-api-owner-${suffix}@example.test`, displayName: 'SMS owner' } }),
    prisma.user.create({ data: { email: `sms-api-member-${suffix}@example.test`, displayName: 'SMS member' } }),
  ])
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Customer support' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support', members: { createMany: {
    data: [{ userId: owner.id, role: 'admin' }, { userId: member.id, role: 'member' }],
  } } } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: owner.id, role: 'owner' },
    { organizationId: organization.id, userId: member.id, role: 'member' },
  ] })
  const transport = smsProviderFixture()
  const agents = await Promise.all(['Customer assistant', 'Backup assistant'].map((name) => prisma.agent.create({
    data: { organizationId: organization.id, teamId: team.id, ownerUserId: owner.id,
      visibility: 'team', name, agentKind: 'shared' },
  })))
  const business = await prisma.smsBusiness.create({ data: { organizationId: organization.id,
    details: { business_name: 'Fixture company' } } })
  const application = await prisma.smsApplication.create({ data: { businessId: business.id, country: 'GB',
    regulationSid: transport.regulationSid, bundleSid: transport.bundleSid, requirements: transport.requirements,
    fields: { business_name: 'Fixture company' }, issues: [], status: 'approved' } })
  const number = await prisma.smsNumber.create({ data: { organizationId: organization.id, businessId: business.id,
    applicationId: application.id, accountSid: transport.provider.config.accountSid,
    providerSid: 'PN' + randomUUID().replaceAll('-', ''), number: '+447700900123', country: 'GB',
    name: 'Customer support', status: 'setup' } })
  await prisma.smsOperation.create({ data: { organizationId: organization.id, actorUserId: owner.id,
    numberId: number.id, applicationId: application.id, key: randomUUID(), kind: 'acquire',
    state: 'succeeded', input: {} } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: organization.id, teamId: team.id,
    provider: 'sms', externalAccountId: randomUUID(), label: number.name, address: number.number, status: 'read_only' } })
  const allocation = await prisma.smsAllocation.create({ data: { numberId: number.id, endpointId: endpoint.id,
    startedAt: new Date(Date.now() - 60000) } })
  const session = async (userId: string, role: string) => {
    const issued = await context.buildSessionForUser({ userId,
      organizationId: organization.id, projectId: project.id, teamId: team.id, providerId: 'local',
      providerType: 'local-bootstrap', roles: [role] })
    await issueRefreshToken(prisma, { userId, organizationId: organization.id, sessionId: issued.sessionId,
      providerId: 'local', providerType: 'local-bootstrap', ttlSeconds: 3600 })
    return issued
  }
  const [ownerSession, memberSession] = await Promise.all([session(owner.id, 'owner'), session(member.id, 'member')])
  context.config.storage.localPath = join(homedir(), '.nessie', 'testing', 'sms-production-sol', 'files')
  const config = transport.provider.config
  const smsRuntime = resolveCommsSmsRuntime({ prisma, provider: transport.provider, warn: () => {}, env: {
    TWILIO_ACCOUNT_SID: config.accountSid, TWILIO_API_KEY_SID: config.apiKeySid,
    TWILIO_API_KEY_SECRET: config.apiKeySecret, TWILIO_AUTH_TOKEN: config.webhookAuthToken,
    NESSIE_SMS_PUBLIC_ORIGIN: 'https://sms-api.example.test',
  }, attachNumberBilling: async () => {}, endNumberBilling: async () => {},
  // A register stand-in: no test calls ARES or Companies House.
  businessRegisters: { lookup: async (country, registrationNumber) => country === 'CZ'
    && registrationNumber === '00006947' ? { legalName: 'Ministerstvo financí', registrationNumber, legalForm: null,
      address: { street: 'Letenská 525/15', city: 'Praha', region: 'Hlavní město Praha', postalCode: '118 00',
        country: 'CZ' } } : null } })
  if (!smsRuntime) throw new Error('Fixture runtime configuration refused')
  transport.seedNumber(number.providerSid!, number.number,
    `${smsRuntime.publicInboundUrl}?allocation=${allocation.id}`)
  const built = await buildApp({ serverContext: context, smsRuntime: configured ? smsRuntime : null })
  const cleanRows = async () => {
    const receipts = await prisma.smsReceipt.findMany({ where: { accountSid: transport.provider.config.accountSid } })
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: receipts.flatMap((row) =>
      [`sms-receipt:${row.id}`, `sms-inbound-financial:${row.id}`]) } } })
    await prisma.smsReceipt.deleteMany({ where: { accountSid: transport.provider.config.accountSid } })
    await prisma.smsOperation.deleteMany({ where: { organizationId: organization.id } })
    await prisma.smsAllocation.deleteMany({ where: { number: { organizationId: organization.id } } })
    await prisma.smsNumber.deleteMany({ where: { organizationId: organization.id } })
    const attachments = await prisma.smsDocument.findMany({ where: { business: { organizationId: organization.id } } })
    await prisma.smsDocument.deleteMany({ where: { business: { organizationId: organization.id } } })
    const files = createFileService({ prisma, storage: getStorage(context.config.storage),
      maxUploadBytes: context.config.storage.maxUploadBytes })
    for (const document of attachments) if (document.attachmentId) await files.delete(document.attachmentId,
      organization.id, { organizationId: organization.id, actorId: owner.id })
    await prisma.smsApplication.deleteMany({ where: { business: { organizationId: organization.id } } })
    await prisma.smsAddress.deleteMany({ where: { business: { organizationId: organization.id } } })
    await prisma.smsBusiness.deleteMany({ where: { organizationId: organization.id } })
    await prisma.agentBinding.deleteMany({ where: { agentId: { in: agents.map((agent) => agent.id) } } })
    await prisma.agent.deleteMany({ where: { id: { in: agents.map((agent) => agent.id) } } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, member.id] } } })
  }
  let closing: Promise<void> | undefined
  const close = () => closing ??= (async () => {
    try {
      await built.app.close()
      await cleanRows()
    } finally {
      await prisma.$disconnect()
    }
  })()
  return { ...built, context, prisma, organization, project, team, owner, member, application, number,
    allocation, transport,
    ownerToken: ownerSession.token, memberToken: memberSession.token, agents, close,
    setCancellation: (cancel: NonNullable<SmsDomainDeps['cancelNumberPayment']>) => {
      smsRuntime.cancelNumberPayment = cancel
    },
    setBilling: (billing: SmsNumberBilling) => { smsRuntime.billingForActor = async (actor) => {
      if (actor.tenant.organizationId !== organization.id || actor.actor.actorId !== owner.id) {
        throw new Error('Fixture actor mismatch')
      }
      return billing
    } },
  }
}

if (process.argv.includes('--serve')) {
  const port = Number(process.env.NESSIE_API_PORT)
  if (!Number.isInteger(port) || port < 1024) throw new Error('Set the fixture worktree API port explicitly')
  const adminOrigin = new URL(process.env.NESSIE_ADMIN_ORIGIN ?? '')
  if (!['localhost', '127.0.0.1'].includes(adminOrigin.hostname)
    || adminOrigin.port !== process.env.NESSIE_ADMIN_PORT || adminOrigin.protocol !== 'http:') {
    throw new Error('Set NESSIE_ADMIN_ORIGIN to the fixture loopback admin port before seeding')
  }
  const fixture = await createSmsApiFixture({ configured: process.env.SMS_API_FIXTURE_UNCONFIGURED !== '1' })
  if (process.env.SMS_PAID_BROWSER_FIXTURE === '1') {
    const quote = { id: 'fixture-monthly', organizationId: fixture.organization.id, country: 'GB',
      numberType: 'mobile' as const, direction: 'monthly' as const, amount: '5.50', currency: 'EUR',
      expiresAt: new Date(Date.now() + 3600000).toISOString(), carrier: null, mcc: null, mnc: null,
      rateBasis: 'monthly_mobile' as const }
    let paid = false
    const payments = new Map<string, string>()
    fixture.setBilling({ authority: { quote: async () => [quote], verify: async (input) => {
      if (input.quoteId !== quote.id || input.organizationId !== quote.organizationId) {
        throw new Error('Synthetic quote binding mismatch')
      }
      return quote
    } }, beginNumber: async (resourceId, quoteId, phoneNumber) => {
      if (quoteId !== quote.id || (payments.has(resourceId) && payments.get(resourceId) !== phoneNumber)) {
        throw new Error('Synthetic payment binding mismatch')
      }
      payments.set(resourceId, phoneNumber)
      return { resource_id: resourceId, phone_number: phoneNumber, state: paid ? 'paid' : 'payment_required',
        acquisition_authorized: paid, checkout_url: paid ? null : 'https://checkout.stripe.com/c/pay/cs_test_synthetic',
        paymentQuote: quote }
    }, numberStatus: async (resourceId) => {
      const phoneNumber = payments.get(resourceId)
      if (!phoneNumber) throw new Error('Synthetic payment missing')
      return { resource_id: resourceId, phone_number: phoneNumber, state: paid ? 'paid' : 'payment_required',
        acquisition_authorized: paid, checkout_url: paid ? null : 'https://checkout.stripe.com/c/pay/cs_test_synthetic',
        paymentQuote: quote }
    } })
    fixture.app.post('/api/__sms_fixture/paid', async (request, reply) => {
      if (request.headers.authorization !== `Bearer ${fixture.ownerToken}`) return reply.code(403).send()
      paid = true
      return { paid }
    })
    fixture.app.get('/api/__sms_fixture/evidence', async (request, reply) => {
      if (request.headers.authorization !== `Bearer ${fixture.ownerToken}`) return reply.code(403).send()
      return { purchases: fixture.transport.requests.filter((row) => row.method === 'POST'
        && row.path.endsWith('/IncomingPhoneNumbers.json')).length, payments: payments.size }
    })
  }
  await fixture.app.listen({ host: '127.0.0.1', port })
  const artifactRoot = join(homedir(), '.nessie', 'testing', 'sms-production-sol')
  await mkdir(artifactRoot, { recursive: true })
  await writeFile(join(artifactRoot, 'api-fixture.json'), JSON.stringify({ port,
    organizationId: fixture.organization.id, teamId: fixture.team.id, applicationId: fixture.application.id,
    numberId: fixture.number.id, agentIds: fixture.agents.map((agent) => agent.id),
    ownerToken: fixture.ownerToken, memberToken: fixture.memberToken }))
  console.log(`SMS real API fixture healthy at http://127.0.0.1:${port}; auth metadata saved outside checkout`)
  let stopping = false
  const commands = createInterface({ input: process.stdin, terminal: false })
  const stop = async () => {
    if (stopping) return
    stopping = true
    commands.close()
    await fixture.close()
    process.exit(0)
  }
  commands.on('line', (line) => { if (line.trim() === 'close') void stop() })
  process.once('SIGINT', stop); process.once('SIGTERM', stop)
}

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createHmac, randomUUID } from 'node:crypto'
import { createWhatsAppSignupVerifier } from '@nessie/comms-meta'
import { createWhatsAppProvider, reconcileWhatsAppSender, processWhatsAppReceipt,
  createLivePersonDisplayResolver, type WhatsAppRuntime } from '@nessie/team-admin'
import { registerWhatsAppConnectRoutes } from '../src/routes/comms/whatsapp-connect.js'
import { createApiResponse } from '../src/lib/api.js'
import { commsRouteDeps, withFixture } from './comms-fixture.js'
import { whatsappProviderFixture } from '../../packages/team-admin/test/whatsapp-provider-fixture.js'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerCustomerCommsSenderRoutes } from '../src/routes/customer-comms-senders.js'
import { registerCommsOverviewRoutes } from '../src/routes/comms/overview.js'

if (process.env.NESSIE_WHATSAPP_E2E_FIXTURE !== '1' || !process.env.DATABASE_URL?.includes('outbox')) {
  throw new Error('WhatsApp browser fixture requires its explicit flag and a dedicated migrated outbox database.')
}
const fixtureLease = new PrismaClient()
try {
await fixtureLease.$transaction(async lease => {
  const [claim] = await lease.$queryRaw<Array<{ locked: boolean }>>`
    SELECT pg_try_advisory_xact_lock(hashtext('whatsapp-browser-fiction-numbers')) AS locked`
  if (!claim?.locked) throw new Error('Another WhatsApp browser fixture owns this database; wait for it to finish.')
await withFixture(async f => {
  // Interrupted runs retain their evidence. Allocate unused fictional numbers instead of deleting that work.
  const reserved = { phoneNumber: { startsWith: '+447700900' } }
  const used = new Set((await Promise.all([
    f.prisma.commsWhatsAppSender.findMany({ where: reserved, select: { phoneNumber: true } }),
    f.prisma.commsWhatsAppConnectSession.findMany({ where: { ...reserved, state: { not: 'cancelled' } },
      select: { phoneNumber: true } }),
  ])).flat().map(row => row.phoneNumber))
  const phoneNumbers = Array.from({ length: 999 }, (_, index) => `+447700900${String(index + 1).padStart(3, '0')}`)
    .filter(number => number !== '+447700900099' && !used.has(number)).slice(0, 4)
  if (phoneNumbers.length !== 4) throw new Error('The fictional phone-number pool is occupied; preserve and inspect its runs.')
  const busySession = await f.prisma.commsWhatsAppConnectSession.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, userId: f.outsiderId, idempotencyKey: randomUUID(),
    phoneNumber: phoneNumbers[3]!, displayName: 'Another person’s pending connection',
    expiresAt: new Date(Date.now() + 900_000),
  } })
  // The generic fixture's unused email channel is not part of this first-time WhatsApp team.
  await f.prisma.commsEndpoint.delete({ where: { id: f.endpointId } })
  await f.prisma.mailboxConnection.delete({ where: { id: f.mailboxId } })
  const app = Fastify()
  const provider = whatsappProviderFixture(createWhatsAppProvider)
  provider.state.online = false
  const busyBusiness = await f.prisma.commsWhatsAppBusiness.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, wabaId: `7${Date.now()}`,
    parentAccountSid: provider.parent.accountSid,
  } })
  await f.prisma.commsWhatsAppSender.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, businessId: busyBusiness.id,
    sessionId: busySession.id, phoneNumber: phoneNumbers[3]!,
  } })
  let configured = true
  let finish: () => void = () => {}
  const finished = new Promise<void>(resolve => { finish = resolve })
  const origin = `http://127.0.0.1:${process.env.NESSIE_ADMIN_PORT}`
  const wabaId = `8${Date.now()}`, phoneNumberId = `9${Date.now()}`
  const runtime: WhatsAppRuntime = { prisma: f.prisma, provider: provider.provider, publicOrigin: 'https://api.example.test',
    encryption: 'synthetic-whatsapp-browser-root', appId: '11111111111', configurationId: '22222222222',
    solutionId: '33333333333', graphVersion: 'v26.0', admitNew: true,
    signupVerifier: createWhatsAppSignupVerifier({ appId: '11111111111', appSecret: 'synthetic-app-secret',
      graphVersion: 'v26.0', fetchImpl: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        const code = url.searchParams.get('code')
        const sessionId = code?.replace('synthetic-code-', '')
          ?? new Headers(init?.headers).get('authorization')?.replace('Bearer synthetic-token-', '')
        const session = sessionId ? await f.prisma.commsWhatsAppConnectSession.findUnique({
          where: { id: sessionId } }) : null
        if (!session) return Response.json({ error: { code: 190 } }, { status: 400 })
        if (url.pathname.endsWith('/oauth/access_token')) {
          return Response.json({ access_token: `synthetic-token-${session.id}`, token_type: 'bearer' })
        }
        const phone = { id: phoneNumberId, display_phone_number: session.phoneNumber,
          code_verification_status: 'VERIFIED', verified_name: 'Meta business name' }
        if (url.pathname === `/v26.0/${wabaId}/phone_numbers`) return Response.json({ data: [phone] })
        if (url.pathname === `/v26.0/${phoneNumberId}`) return Response.json(phone)
        return Response.json({ error: { code: 100 } }, { status: 400 })
      } }) }
  const deps = commsRouteDeps(f, f.memberId)
  Object.assign(deps, { parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: (request: { headers: Record<string, string> }) =>
      request.headers['content-type']?.startsWith('application/json') ?? false,
    allowedCorsOrigins: new Set([origin]), personDisplays: createLivePersonDisplayResolver(),
    config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } } })
  app.addHook('onRequest', async request => {
    if (!configured && request.url === '/api/comms/whatsapp/status') runtime.admitNew = false
  })
  registerWhatsAppConnectRoutes(app, deps, runtime)
  registerCustomerCommsEndpointRoutes(app, deps)
  registerCustomerCommsConversationRoutes(app, deps, null, { stages: async () => ({ state: 'not_configured' }) })
  registerCustomerCommsSenderRoutes(app, deps)
  registerCommsOverviewRoutes(app, deps, async () => ({ state: 'not_configured' }))
  app.get('/health', () => ({ ok: true }))
  app.get('/api/comms/crm-authorities', () => createApiResponse({ catalogEntryId: 'synthetic-unconfigured-crm',
    authorities: [], teams: [{ id: f.teamId, name: 'Support', canConfigure: true,
      externalOrgId: null, externalTeamId: null }] }))
  app.get('/api/comms/newsletter/forms', () => createApiResponse({ forms: [] }))
  app.get('/api/comms/contact-forms', () => createApiResponse({ forms: [] }))
  app.get('/api/comms/meta/status', () => createApiResponse({ configured: false, humanAgentWindow: false }))
  app.get('/api/sms/status', () => createApiResponse({ configured: false, quotation: 'unavailable',
    hostedIdentity: 'unavailable', geoPermissionManagement: 'console' }))
  app.get('/api/__fixture/state', async () => ({ organizationId: f.organizationId, teamId: f.teamId, userId: f.memberId,
    phoneNumbers,
    wabaId, phoneNumberId, sessions: await f.prisma.commsWhatsAppConnectSession.findMany({
      where: { organizationId: f.organizationId }, select: { id: true, phoneNumber: true, state: true } }),
    senders: await f.prisma.commsWhatsAppSender.findMany({ where: { organizationId: f.organizationId },
      select: { state: true, failureCode: true, business: { select: { state: true, failureCode: true } } } }),
    accountCreates: provider.state.accountCreates, senderCreates: provider.state.senderCreates }))
  app.post('/api/__fixture/reconcile', async () => {
    const senders = await f.prisma.commsWhatsAppSender.findMany({ where: { organizationId: f.organizationId,
      session: { userId: f.memberId } } })
    for (const sender of senders) await reconcileWhatsAppSender(runtime, sender.id)
    return { ok: true }
  })
  app.post('/api/__fixture/online', async () => { provider.state.online = true; return { ok: true } })
  app.post('/api/__fixture/uncertain', async () => {
    provider.state.loseSenderResponse = true; provider.state.hideSender = true; return { ok: true }
  })
  app.post('/api/__fixture/discover', async () => {
    provider.state.hideSender = false; return { ok: true }
  })
  app.post<{ Querystring: { username?: string } }>('/api/__fixture/inbound', async request => {
    const sender = await f.prisma.commsWhatsAppSender.findFirstOrThrow({ where: {
      organizationId: f.organizationId, state: 'online' }, include: { business: true } })
    const messageSid = `SM${randomUUID().replaceAll('-', '')}`
    const fields = { AccountSid: provider.child.accountSid, MessageSid: messageSid,
      From: request.query.username === 'true' ? 'whatsapp:US.ABC447700900099' : 'whatsapp:+447700900099',
      To: `whatsapp:${sender.phoneNumber}`, NumMedia: '0',
      Body: 'Callback text is not used as the stored message.' }
    provider.messages.set(messageSid, { sid: messageSid, account_sid: provider.child.accountSid,
      from: fields.From, to: fields.To, body: 'Bonjour, can I book a table for Friday?', num_media: '0',
      direction: 'inbound', status: 'received', date_created: new Date().toUTCString(), error_code: null })
    const path = `/api/comms/webhooks/whatsapp/${sender.id}/inbound`
    const signature = createHmac('sha1', provider.child.authToken).update(Object.keys(fields).sort()
      .reduce((value, key) => value + key + fields[key as keyof typeof fields], runtime.publicOrigin + path)).digest('base64')
    for (let retry = 0; retry < 2; retry += 1) {
      const response = await app.inject({ method: 'POST', url: path, payload: new URLSearchParams(fields).toString(),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature } })
      if (response.statusCode !== 200) throw new Error(response.body)
    }
    const receipt = await f.prisma.commsWhatsAppReceipt.findFirstOrThrow({ where: { senderId: sender.id, messageSid } })
    // Controlled queue drain calls the production worker's processor; external HTTP remains synthetic.
    await processWhatsAppReceipt(runtime, receipt.id)
    await processWhatsAppReceipt(runtime, receipt.id)
    return { ok: true }
  })
  app.post('/api/__fixture/refuse', async () => { provider.state.refuseSenderOnce = true; return { ok: true } })
  app.post('/api/__fixture/revoke', async () => {
    await f.prisma.organizationMember.updateMany({ where: { organizationId: f.organizationId, userId: f.memberId },
      data: { role: 'member' } })
    return { ok: true }
  })
  app.post('/api/__fixture/restore', async () => {
    await f.prisma.organizationMember.updateMany({ where: { organizationId: f.organizationId, userId: f.memberId },
      data: { role: 'admin' } })
    return { ok: true }
  })
  app.post('/api/__fixture/unconfigured', async () => { configured = false; return { ok: true } })
  app.post('/api/__fixture/finish', async () => { setImmediate(finish); return { ok: true } })
  await app.listen({ host: '127.0.0.1', port: Number(process.env.NESSIE_API_PORT) })
  process.stdout.write(`WhatsApp browser fixture ${randomUUID()} ready\n`)
  try { await finished } finally {
    await app.close()
    provider.provider.close()
    await f.prisma.commsWhatsAppReceipt.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppSender.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppConnectSession.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppBusiness.deleteMany({ where: { organizationId: f.organizationId } })
  }
})
}, { timeout: 900_000 })
} finally { await fixtureLease.$disconnect() }

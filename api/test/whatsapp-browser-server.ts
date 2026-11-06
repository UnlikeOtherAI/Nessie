import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import { createWhatsAppSignupVerifier } from '@nessie/comms-meta'
import { createWhatsAppProvider, reconcileWhatsAppSender, type WhatsAppRuntime } from '@nessie/team-admin'
import { registerWhatsAppConnectRoutes } from '../src/routes/comms/whatsapp-connect.js'
import { createApiResponse } from '../src/lib/api.js'
import { commsRouteDeps, withFixture } from './comms-fixture.js'
import { whatsappProviderFixture } from '../../packages/team-admin/test/whatsapp-provider-fixture.js'

if (process.env.NESSIE_WHATSAPP_E2E_FIXTURE !== '1' || !process.env.DATABASE_URL?.includes('outbox')) {
  throw new Error('WhatsApp browser fixture requires its explicit flag and a dedicated migrated outbox database.')
}
await withFixture(async f => {
  const app = Fastify()
  const provider = whatsappProviderFixture(createWhatsAppProvider)
  provider.state.online = false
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
    allowedCorsOrigins: new Set([origin]), config: { mode: 'local' } })
  app.addHook('onRequest', async request => {
    if (!configured && request.url === '/api/comms/whatsapp/status') runtime.admitNew = false
  })
  registerWhatsAppConnectRoutes(app, deps, runtime)
  app.get('/health', () => ({ ok: true }))
  app.get('/api/comms/endpoints', () => createApiResponse({ endpoints: [], availableMailboxes: [] }))
  app.get('/api/comms/newsletter/forms', () => createApiResponse({ forms: [] }))
  app.get('/api/comms/contact-forms', () => createApiResponse({ forms: [] }))
  app.get('/api/comms/meta/status', () => createApiResponse({ configured: false, humanAgentWindow: false }))
  app.get('/api/sms/status', () => createApiResponse({ configured: false, quotation: 'unavailable',
    hostedIdentity: 'unavailable', geoPermissionManagement: 'console' }))
  app.get('/api/__fixture/state', async () => ({ organizationId: f.organizationId, teamId: f.teamId, userId: f.memberId,
    wabaId, phoneNumberId, sessions: await f.prisma.commsWhatsAppConnectSession.findMany({
      where: { organizationId: f.organizationId }, select: { id: true, phoneNumber: true, state: true } }),
    senders: await f.prisma.commsWhatsAppSender.findMany({ where: { organizationId: f.organizationId },
      select: { state: true, failureCode: true, business: { select: { state: true, failureCode: true } } } }),
    accountCreates: provider.state.accountCreates, senderCreates: provider.state.senderCreates }))
  app.post('/api/__fixture/reconcile', async () => {
    const senders = await f.prisma.commsWhatsAppSender.findMany({ where: { organizationId: f.organizationId } })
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
    await f.prisma.commsWhatsAppSender.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppConnectSession.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppBusiness.deleteMany({ where: { organizationId: f.organizationId } })
  }
})

import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, openSecret } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { beginWhatsAppConnect, confirmWhatsAppConnect, exchangeWhatsAppHandoff, readWhatsAppConnect,
  recordWhatsAppSignup } from '../src/whatsapp-connect.js'
import { reconcileWhatsAppSender } from '../src/whatsapp-registration.js'
import { recoverWhatsAppConnect } from '../src/whatsapp-connect-recovery.js'
import type { WhatsAppRuntime } from '../src/whatsapp-runtime.js'
import { whatsappProviderFixture } from './whatsapp-provider-fixture.js'
import { commsSourceFixture } from './comms-source-fixture.js'
import { MetaGraphError, type WhatsAppSignupVerifier } from '@nessie/comms-meta'

if (!process.env.DATABASE_URL) throw new Error('WhatsApp onboarding tests require an isolated DATABASE_URL')
const metaId = () => `${randomInt(100_000_000, 999_999_999)}${randomInt(10_000, 99_999)}`
const number = () => `+44${randomInt(1_000_000_000, 9_999_999_999)}`
const input = () => ({ idempotencyKey: randomUUID(), phoneNumber: number(), displayName: 'Example business', locale: 'en-GB' as const })
const signupOrigin = 'https://api.example.test'
const verifier: WhatsAppSignupVerifier = { appId: '11111111111',
  verify: async () => ({ displayName: 'Meta business name' }) }
const clean = async (prisma: PrismaClient, organizationId: string) => {
  await prisma.commsWhatsAppSender.deleteMany({ where: { organizationId } })
  await prisma.commsWhatsAppConnectSession.deleteMany({ where: { organizationId } })
  await prisma.commsWhatsAppBusiness.deleteMany({ where: { organizationId } })
}
const fixture = async (run: (f: {
  prisma: PrismaClient; actor: AuthorizedActionContext; runtime: WhatsAppRuntime;
  provider: ReturnType<typeof whatsappProviderFixture>
}) => Promise<void>) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `WhatsApp ${randomUUID()}` } })
  const user = await prisma.user.create({ data: {} })
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Support' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support' } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
    const actor: AuthorizedActionContext = { actor: { actorId: user.id, actorType: 'user', roles: ['admin'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }
    const provider = whatsappProviderFixture()
    const runtime: WhatsAppRuntime = { prisma, provider: provider.provider, encryption: 'synthetic-wa-encryption',
      publicOrigin: signupOrigin, appId: metaId(), configurationId: metaId(), solutionId: metaId(),
      graphVersion: 'v26.0', admitNew: true, signupVerifier: verifier }
    await run({ prisma, actor, runtime, provider })
  } finally {
    await clean(prisma, org.id)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
}
const authorize = async (prisma: PrismaClient, actor: AuthorizedActionContext, wabaId = metaId()) => {
  const started = await beginWhatsAppConnect(prisma, actor, input(), signupOrigin)
  const url = new URL(started.launchUrl!)
  const token = new URLSearchParams(url.hash.slice(1)).get('token')!
  const browser = await exchangeWhatsAppHandoff(prisma, started.session.id, token)
  await recordWhatsAppSignup(prisma, { id: started.session.id, browserToken: browser.browserToken,
    wabaId, phoneNumberId: metaId(), code: started.session.id }, verifier)
  return { id: started.session.id, browser, token, wabaId }
}
const senderFor = async (prisma: PrismaClient, sessionId: string) => prisma.commsWhatsAppSender.findUniqueOrThrow({
  where: { sessionId }, include: { business: true } })

test('concurrent start, capability redemption and confirmation bind one operation and one provider sender', () => fixture(async f => {
  const details = input()
  const starts = await Promise.all(Array.from({ length: 4 }, () =>
    beginWhatsAppConnect(f.prisma, f.actor, details, signupOrigin)))
  assert.equal(new Set(starts.map(row => row.session.id)).size, 1)
  const id = starts[0]!.session.id
  const stored = await f.prisma.commsWhatsAppConnectSession.findUniqueOrThrow({ where: { id } })
  let browser: Awaited<ReturnType<typeof exchangeWhatsAppHandoff>> | undefined
  for (const start of starts) {
    const token = new URLSearchParams(new URL(start.launchUrl!).hash.slice(1)).get('token')!
    try { browser = await exchangeWhatsAppHandoff(f.prisma, id, token) } catch { /* only the final handoff is live */ }
  }
  assert.ok(browser)
  assert.equal(stored.handoffHash?.length, 64)
  const ids = { wabaId: metaId(), phoneNumberId: metaId() }
  await Promise.all(Array.from({ length: 3 }, () => recordWhatsAppSignup(f.prisma, {
    id, browserToken: browser.browserToken, ...ids, code: id }, verifier)))
  await Promise.all(Array.from({ length: 3 }, () =>
    confirmWhatsAppConnect(f.prisma, f.actor, id, f.provider.parent.accountSid)))
  const sender = await senderFor(f.prisma, id)
  await Promise.all(Array.from({ length: 3 }, () => reconcileWhatsAppSender(f.runtime, sender.id)))
  await reconcileWhatsAppSender(f.runtime, sender.id)
  const view = await readWhatsAppConnect(f.prisma, f.actor, id)
  assert.equal(view.state, 'connected')
  assert.equal(f.provider.state.accountCreates, 1)
  assert.equal(f.provider.state.senderCreates, 1)
  assert.deepEqual(f.provider.state.profileNames, ['Meta business name'],
    'the internal channel label cannot rename the sender')
  const business = (await senderFor(f.prisma, id)).business
  assert.ok(business.authTokenCiphertext && !business.authTokenCiphertext.includes(f.provider.child.authToken))
  assert.equal(openSecret(f.runtime.encryption, business.authTokenCiphertext,
    AT_REST_SECRET_PURPOSE.commsWhatsAppCredential), f.provider.child.authToken)
  const endpoint = await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: view.endpointId! },
    include: { grants: true } })
  assert.equal(endpoint.teamId, f.actor.tenant.teamId)
  assert.equal(endpoint.status, 'read_only', 'registration does not authorize unpaid sending')
  assert.equal(endpoint.grants.length, 1)
  assert.equal(endpoint.grants[0]!.userId, f.actor.actor.actorId)
}))

test('an authenticated credential rotation refreshes the same account without creating another sender', () => fixture(async f => {
  const flow = await authorize(f.prisma, f.actor)
  await confirmWhatsAppConnect(f.prisma, f.actor, flow.id, f.provider.parent.accountSid)
  const sender = await senderFor(f.prisma, flow.id)
  await reconcileWhatsAppSender(f.runtime, sender.id)
  await reconcileWhatsAppSender(f.runtime, sender.id)
  f.provider.child.authToken = 'synthetic-rotated-child-token'
  await reconcileWhatsAppSender(f.runtime, sender.id)
  const business = (await senderFor(f.prisma, flow.id)).business
  assert.equal(openSecret(f.runtime.encryption, business.authTokenCiphertext!,
    AT_REST_SECRET_PURPOSE.commsWhatsAppCredential), f.provider.child.authToken)
  assert.equal(f.provider.state.accountCreates, 1)
  assert.equal(f.provider.state.senderCreates, 1)
}))

test('a lost account-create response recovers the accepted account without creating another', () => fixture(async f => {
  const flow = await authorize(f.prisma, f.actor)
  await confirmWhatsAppConnect(f.prisma, f.actor, flow.id, f.provider.parent.accountSid)
  const sender = await senderFor(f.prisma, flow.id)
  f.provider.state.loseAccountResponse = true
  await reconcileWhatsAppSender(f.runtime, sender.id)
  assert.equal((await readWhatsAppConnect(f.prisma, f.actor, flow.id)).state, 'uncertain')
  await reconcileWhatsAppSender(f.runtime, sender.id)
  await reconcileWhatsAppSender(f.runtime, sender.id)
  assert.equal((await readWhatsAppConnect(f.prisma, f.actor, flow.id)).state, 'connected')
  assert.equal(f.provider.state.accountCreates, 1)
  assert.equal(f.provider.state.senderCreates, 1)
}))

test('an uncertain sender is never retried while invisible and recovers once the provider lists it', () => fixture(async f => {
  const flow = await authorize(f.prisma, f.actor)
  await confirmWhatsAppConnect(f.prisma, f.actor, flow.id, f.provider.parent.accountSid)
  const sender = await senderFor(f.prisma, flow.id)
  f.provider.state.loseSenderResponse = true
  await reconcileWhatsAppSender(f.runtime, sender.id)
  f.provider.state.hideSender = true
  for (let i = 0; i < 3; i += 1) await reconcileWhatsAppSender(f.runtime, sender.id)
  assert.equal(f.provider.state.senderCreates, 1)
  assert.equal((await readWhatsAppConnect(f.prisma, f.actor, flow.id)).state, 'uncertain')
  await assert.rejects(recoverWhatsAppConnect(f.prisma, f.actor, flow.id, true), { code: 'REGISTRATION_NOT_RETRYABLE' })
  f.provider.state.hideSender = false
  await reconcileWhatsAppSender(f.runtime, sender.id)
  assert.equal((await readWhatsAppConnect(f.prisma, f.actor, flow.id)).state, 'connected')
  assert.equal(f.provider.state.senderCreates, 1)
}))

test('an explicit retry preserves refusal evidence and retries only a proven provider rejection', () => fixture(async f => {
  const flow = await authorize(f.prisma, f.actor)
  await confirmWhatsAppConnect(f.prisma, f.actor, flow.id, f.provider.parent.accountSid)
  const sender = await senderFor(f.prisma, flow.id)
  f.provider.state.refuseSenderOnce = true
  await reconcileWhatsAppSender(f.runtime, sender.id)
  assert.equal((await readWhatsAppConnect(f.prisma, f.actor, flow.id)).state, 'failed')
  await recoverWhatsAppConnect(f.prisma, f.actor, flow.id, true)
  const audit = await f.prisma.auditLog.findFirstOrThrow({ where: { organizationId: f.actor.tenant.organizationId,
    resourceType: 'whatsapp_onboarding', resourceId: flow.id } })
  assert.equal((audit.metadata as { senderFailureCode: string }).senderFailureCode, 'TWILIO_63110')
  await reconcileWhatsAppSender(f.runtime, sender.id)
  await reconcileWhatsAppSender(f.runtime, sender.id)
  assert.equal((await readWhatsAppConnect(f.prisma, f.actor, flow.id)).state, 'connected')
  assert.equal(f.provider.state.senderCreates, 2)
  assert.equal(f.provider.state.accountCreates, 1)
}))

test('ownership hashes, signup ids and the selected team cannot be replayed or substituted', () => fixture(async f => {
  const flow = await authorize(f.prisma, f.actor)
  await assert.rejects(exchangeWhatsAppHandoff(f.prisma, flow.id, flow.token), { status: 403 })
  await assert.rejects(recordWhatsAppSignup(f.prisma, { id: flow.id, browserToken: flow.browser.browserToken,
    wabaId: metaId(), phoneNumberId: metaId(), code: flow.id }, verifier), { code: 'SIGNUP_BINDING_CONFLICT' })
  const project = await f.prisma.project.findFirstOrThrow({ where: { organizationId: f.actor.tenant.organizationId } })
  const other = await f.prisma.team.create({ data: { projectId: project.id, name: 'Other' } })
  await f.prisma.teamMember.create({ data: { teamId: other.id, userId: f.actor.actor.actorId } })
  const otherActor = { ...f.actor, tenant: { ...f.actor.tenant, teamId: other.id } }
  await assert.rejects(readWhatsAppConnect(f.prisma, otherActor, flow.id), { status: 404 })
  await confirmWhatsAppConnect(f.prisma, f.actor, flow.id, f.provider.parent.accountSid)
  const competing = await authorize(f.prisma, otherActor, flow.wabaId)
  await assert.rejects(confirmWhatsAppConnect(f.prisma, otherActor, competing.id, f.provider.parent.accountSid),
    { code: 'BUSINESS_CONNECTED_ELSEWHERE' })
  const sender = await senderFor(f.prisma, flow.id)
  await assert.rejects(f.prisma.commsWhatsAppSender.update({ where: { id: sender.id }, data: { teamId: other.id } }))
  await assert.rejects(f.prisma.commsWhatsAppSender.update({ where: { id: sender.id },
    data: { phoneNumber: number() } }))
}))

test('revoked local management authority blocks provider creation and retains the operation for recovery', () => fixture(async f => {
  const flow = await authorize(f.prisma, f.actor)
  await confirmWhatsAppConnect(f.prisma, f.actor, flow.id, f.provider.parent.accountSid)
  const sender = await senderFor(f.prisma, flow.id)
  await f.prisma.organizationMember.updateMany({ where: { organizationId: f.actor.tenant.organizationId,
    userId: f.actor.actor.actorId }, data: { role: 'member' } })
  await f.prisma.teamMember.updateMany({ where: { teamId: f.actor.tenant.teamId,
    userId: f.actor.actor.actorId }, data: { role: 'member' } })
  await reconcileWhatsAppSender(f.runtime, sender.id)
  assert.equal(f.provider.state.accountCreates, 0)
  assert.equal((await readWhatsAppConnect(f.prisma, f.actor, flow.id)).failureCode, 'authority_required')
  assert.ok(await f.prisma.commsWhatsAppSender.findUnique({ where: { id: sender.id } }))
}))

test('unproved browser results cannot authorize creation, and an accepted proof cannot move to another operation',
  () => fixture(async f => {
    const start = await beginWhatsAppConnect(f.prisma, f.actor, input(), signupOrigin)
    const token = new URLSearchParams(new URL(start.launchUrl!).hash.slice(1)).get('token')!
    const browser = await exchangeWhatsAppHandoff(f.prisma, start.session.id, token)
    const result = { id: start.session.id, browserToken: browser.browserToken,
      code: randomUUID(), wabaId: metaId(), phoneNumberId: metaId() }
    let checks = 0
    const refused: WhatsAppSignupVerifier = { appId: verifier.appId, verify: async () => {
      checks += 1
      throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
    } }
    await assert.rejects(recordWhatsAppSignup(f.prisma, { ...result, browserToken: 'not-a-capability' }, refused),
      { code: 'SIGNUP_UNAVAILABLE' })
    assert.equal(checks, 0)
    await assert.rejects(recordWhatsAppSignup(f.prisma, result, refused), { code: 'SIGNUP_NOT_AUTHORIZED' })
    await assert.rejects(confirmWhatsAppConnect(f.prisma, f.actor, result.id, f.provider.parent.accountSid),
      { code: 'SIGNUP_UNAVAILABLE' })
    assert.equal(f.provider.state.accountCreates, 0)
    await recordWhatsAppSignup(f.prisma, result, verifier)
    await recordWhatsAppSignup(f.prisma, result, refused)
    assert.equal(checks, 1, 'an identical saved result needs no second code exchange')
    const row = await f.prisma.commsWhatsAppConnectSession.findUniqueOrThrow({ where: { id: result.id } })
    assert.equal(row.metaProofHash?.length, 64)
    assert.equal(JSON.stringify(row).includes(result.code), false)
    await assert.rejects(f.prisma.commsWhatsAppConnectSession.update({ where: { id: row.id },
      data: { metaProofHash: 'a'.repeat(64) } }))
    const second = await beginWhatsAppConnect(f.prisma, f.actor, input(), signupOrigin)
    const secondToken = new URLSearchParams(new URL(second.launchUrl!).hash.slice(1)).get('token')!
    const secondBrowser = await exchangeWhatsAppHandoff(f.prisma, second.session.id, secondToken)
    await assert.rejects(recordWhatsAppSignup(f.prisma, { ...result, id: second.session.id,
      browserToken: secondBrowser.browserToken }, verifier), { code: 'SIGNUP_BINDING_CONFLICT' })
    assert.equal((await readWhatsAppConnect(f.prisma, f.actor, second.session.id)).state, 'signup')
  }))

test('a new UOA login never replaces the original revoked signup authority or creates identity mirrors', async t => {
  const f = await commsSourceFixture(t)
  try {
    const source = await f.identity(0)
    await assert.rejects(beginWhatsAppConnect(f.prisma, source.raw, input(), signupOrigin), { code: 'AUTHORITY_REQUIRED' })
    const flow = await authorize(f.prisma, source.actor)
    const current = await f.identity(0)
    const provider = whatsappProviderFixture()
    await confirmWhatsAppConnect(f.prisma, current.actor, flow.id, provider.parent.accountSid)
    const renewed = await f.identity(0)
    await f.prisma.uoaAssuranceCredential.update({ where: { id: current.proof }, data: { revokedAt: new Date() } })
    const sender = await senderFor(f.prisma, flow.id)
    const runtime: WhatsAppRuntime = { prisma: f.prisma, encryption: 'test', provider: provider.provider,
      humanAuthority: f.deps.humanAuthority, publicOrigin: signupOrigin, appId: metaId(), configurationId: metaId(),
      solutionId: metaId(), graphVersion: 'v26.0', admitNew: true, signupVerifier: verifier }
    await reconcileWhatsAppSender(runtime, sender.id)
    assert.equal(provider.state.accountCreates, 0)
    assert.equal((await readWhatsAppConnect(f.prisma, current.actor, flow.id)).failureCode, 'authority_required')
    await recoverWhatsAppConnect(f.prisma, renewed.actor, flow.id, false)
    await reconcileWhatsAppSender(runtime, sender.id)
    assert.equal((await readWhatsAppConnect(f.prisma, renewed.actor, flow.id)).state, 'pending')
    await reconcileWhatsAppSender(runtime, sender.id)
    assert.equal((await readWhatsAppConnect(f.prisma, renewed.actor, flow.id)).state, 'connected')
    assert.equal(provider.state.accountCreates, 1, 'explicit source renewal resumes the original registration')
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
    const people = await f.prisma.user.findMany({ where: { id: { in: f.people.map(person => person.id) } },
      select: { email: true, displayName: true } })
    assert.ok(people.every(person => person.email === null && person.displayName === null))
  } finally { await clean(f.prisma, f.org.id) }
})

import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { AgentAccessUnavailableError, createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { listAgentsForUser, findEntitledAgent, listAgentsPage } from '../src/agent-list.js'
import { createAgentRecord } from '../src/agent-create.js'
import { ensureMailRoutingTrigger } from '../src/mail-automation-triggers.js'
import { captureScheduledLaunchOrigin } from '../src/trigger-launch-origin.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-agent-owner-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

/** A UOA-bound organisation, one person and their prepared request actor, with a scripted UOA. */
const boundOwner = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const proofId = randomUUID()
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: proofId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proofId }
  await prisma.uoaAssuranceCredential.create({ data: { id: proofId, assuranceId: 'upstream-assurance',
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain,
    expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference') } })
  // How long UOA says a decision may be reused, and whether it answers at all.
  const state = { requests: 0, inTransaction: false, upstreamDown: false, recheckMs: 60_000 }
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => {
      assert.equal(state.inTransaction, false, 'owner admission performs no HTTP under product locks')
      state.requests++
      if (state.upstreamDown) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'upstream-assurance', method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + state.recheckMs).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'private-agent-create', uoaIdentity: identity } })
  const prepared = await prepareActorHumanAuthority(admission, source)
  assert.ok(prepared.actorContext)
  return { prisma, organization, team, user, proofId, state, admission, source, actor: prepared.actorContext }
}

databaseTest('bound private creation consumes original custody without membership copies or profile fallback', async t => {
  const { prisma, organization, team, user, proofId, state, actor } = await boundOwner(t)
  const input = { name: 'Canonical owner agent', role: 'assistant', visibility: 'private' as const,
    organizationId: organization.id, teamId: team.id, ownerUserId: user.id, sourceActor: actor }
  const before = state.requests
  const agent = await prisma.$transaction(async tx => {
    state.inTransaction = true
    try { return await createAgentRecord(tx, input) } finally { state.inTransaction = false }
  })
  assert.equal(state.requests, before)
  assert.equal(agent.ownerUserId, user.id)
  assert.equal(agent.owner?.displayName, undefined)
  assert.ok(agent.homeChannelId)
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
  const scope = { userId: user.id, organizationId: organization.id, teamId: team.id,
    includeUnbound: false, sourceActor: actor }
  assert.equal((await listAgentsForUser(prisma, user.id, organization.id, team.id,
    false, false, actor)).some(row => row.id === agent.id), true)
  assert.equal((await findEntitledAgent(prisma, agent.id, scope))?.id, agent.id)
  assert.equal((await listAgentsPage(prisma, scope, 'mine')).data.some(row => row.id === agent.id), true)
  assert.deepEqual(await listAgentsForUser(prisma, user.id, organization.id, team.id, true), [])
  assert.equal(await findEntitledAgent(prisma, agent.id, { ...scope,
    sourceActor: JSON.parse(JSON.stringify(actor)) }), null)
  await assert.rejects(prisma.$transaction(tx => createAgentRecord(tx, { ...input,
    name: 'Serialized grant', sourceActor: JSON.parse(JSON.stringify(input.sourceActor)) })), /active member/)
  await prisma.uoaAssuranceCredential.update({ where: { id: proofId }, data: { revokedAt: new Date() } })
  await assert.rejects(prisma.$transaction(tx => createAgentRecord(tx, { ...input, name: 'Revoked grant' })), /active member/)
  assert.deepEqual(await listAgentsForUser(prisma, user.id, organization.id, team.id,
    true, true, actor), [])
  assert.equal(await prisma.agent.count({ where: { organizationId: organization.id } }), 1)
  assert.equal(state.requests, before)
})

databaseTest('a receipt that lapses before the read is prepared again; an outage is retryable, never "not found"', async t => {
  const { prisma, organization, team, user, state, admission, source, actor } = await boundOwner(t)
  const agent = await prisma.$transaction(tx => createAgentRecord(tx, { name: 'Personal model agent',
    role: 'assistant', visibility: 'private', organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, sourceActor: actor }))
  const read = async (recheckMs: number, upstreamDownAfterPrepare = false) => {
    // A request prepared on a decision UOA allows reusing only briefly, read after it lapsed.
    state.recheckMs = recheckMs
    const { actorContext } = await prepareActorHumanAuthority(admission, source, { fresh: true })
    assert.ok(actorContext)
    state.recheckMs = 60_000
    state.upstreamDown = upstreamDownAfterPrepare
    await new Promise(resolve => setTimeout(resolve, recheckMs + 500))
    return findEntitledAgent(prisma, agent.id, { userId: user.id, organizationId: organization.id,
      teamId: team.id, includeUnbound: false, sourceActor: actorContext })
  }
  const before = state.requests
  assert.equal((await read(1_000))?.id, agent.id)
  assert.ok(state.requests > before + 2, 'the lapsed decision was read again from UOA')
  await assert.rejects(read(1_000, true), AgentAccessUnavailableError)
})

databaseTest('a new private mailbox wake uses the original selected-team UOA proof', async t => {
  const { prisma, organization, team, user, state, actor } = await boundOwner(t)
  const agent = await createAgentRecord(prisma, { name: 'Private mail reader', role: 'assistant', visibility: 'private',
    organizationId: organization.id, teamId: team.id, ownerUserId: user.id, sourceActor: actor })
  const captured = captureScheduledLaunchOrigin({ actorContext: actor, ledgerSigningConfigured: true })
  assert.ok(captured.kind === 'captured')
  const before = state.requests
  const triggerId = await prisma.$transaction(async tx => {
    state.inTransaction = true
    try {
      return await ensureMailRoutingTrigger(tx, { accountId: randomUUID(), agentId: agent.id,
        source: 'mailbox', launchOrigin: captured.launchOrigin, actorContext: actor })
    } finally { state.inTransaction = false }
  })
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  assert.equal(trigger.targetChannelId, agent.homeChannelId)
  assert.equal((trigger.config as { createdByUserId: string }).createdByUserId, user.id)
  // A mailbox rule from its first write: the conversation it opens in the
  // private home is untitled, as its name is for live mailbox readers only.
  assert.ok((trigger.config as { mailboxRouting?: unknown }).mailboxRouting)
  assert.ok(trigger.reportThreadId, 'the rule reports into a conversation of its own in the private home')
  assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: trigger.reportThreadId } })).title, null)
  assert.equal(state.requests, before)
})

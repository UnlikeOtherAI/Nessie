import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { createAgentTrigger, EmailTriggerSetupError, ensurePersonalAssistantHome, ensureSharedAgentDm,
  isAgentTriggerAccessibleToActor,
  mailRoutingRuleMailbox, mailRoutingTriggerVisibility, resolveAgentTriggerHolder } from '@nessie/team-admin'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'
import { createAccountsHarness } from './accounts-harness.js'
import { registerEmailTriggerSetupRoutes } from '../src/routes/trigger-email-setup.js'
import { registerTriggerReadRoutes } from '../src/routes/trigger-reads.js'
import { registerEmailTriggerReplyRoutes } from '../src/routes/trigger-email-replies.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('email source routes pass the actual requester and recheck live admission before their strict DTO', async t => {
  const prisma = new PrismaClient()
  let hosted: AuthorizedActionContext | undefined
  let directRoomOnly = false
  const h = await createAccountsHarness(prisma, (app, deps) => {
    registerEmailTriggerSetupRoutes(app, deps)
    registerEmailTriggerReplyRoutes(app, deps)
    app.addHook('onRequest', async request => {
      if (hosted || directRoomOnly) request.authenticatedWith = 'session'
      if (directRoomOnly) request.directRoomTriggersOnly = true
    })
    registerTriggerReadRoutes(app, { ...deps,
      requireActorContext: (request, reply) => hosted ?? deps.requireActorContext(request, reply),
      resolveAgentTriggerHolder: (actor, id) => resolveAgentTriggerHolder(prisma, actor, id),
      isTriggerAccessibleToActor: (actor, record) => record.agentId
        ? isAgentTriggerAccessibleToActor(prisma, actor, { agentId: record.agentId, id: record.id })
        : Promise.resolve(false),
    })
  })
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  h.as('admin')
  await prisma.agentBinding.create({ data: { agentId: h.ids.agentShared, channelId: h.ids.channel } })
  await prisma.teamMember.create({ data: { teamId: h.ids.team, userId: h.ids.users.admin } })
  await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxShared }, data: { status: 'active' } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: h.ids.organizationId,
    teamId: h.ids.team, provider: 'email', externalAccountId: h.ids.mailboxShared, mailboxConnectionId: h.ids.mailboxShared,
    label: 'Support email', address: 'support@example.test', status: 'read_only' } })
  await prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, userId: h.ids.users.admin,
    role: 'manager', grantedByUserId: h.ids.users.admin } })
  await prisma.commsEndpointAgentAccess.create({ data: { endpointId: endpoint.id, agentId: h.ids.agentShared,
    organizationId: h.ids.organizationId, grantedByUserId: h.ids.users.admin, mode: 'draft' } })
  const url = '/api/v1/workflows/agents/' + h.ids.agentShared + '/trigger-sources'
  const allowed = await h.app.inject({ method: 'GET', url })
  assert.equal(allowed.statusCode, 200, allowed.body)
  const rows = allowed.json().data
  assert.equal(rows.length, 1)
  assert.equal(rows[0].endpointId, endpoint.id)
  assert.equal(rows[0].receivesInbox, false, 'read-only source is never presented as receiving customer wakes')
  assert.equal(Object.hasOwn(rows[0], 'triggerId'), false)
  const choices = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/agents/' + h.ids.agentShared + '/email-trigger-options' })
  assert.equal(choices.statusCode, 200, choices.body)
  assert.ok(choices.json().data.accounts.every((row: { incomingMailActions: unknown }) => row.incomingMailActions))
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: h.ids.organizationId, userId: h.ids.users.admin } }, data: { role: 'member' } })
  const revoked = await h.app.inject({ method: 'GET', url })
  assert.equal(revoked.statusCode, 404, 'stale admin session claim cannot read the manager-only source projection')
  assert.equal(revoked.json().error.code, 'EMAIL_TRIGGER_UNAVAILABLE')
  h.as('member')
  const pa = await prisma.agent.create({ data: { organizationId: h.ids.organizationId, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  const home = await ensurePersonalAssistantHome(prisma, { agentId: pa.id,
    organizationId: h.ids.organizationId, teamId: h.ids.team, userId: h.ids.users.member })
  // A conversation the person has with the PA in its home, as every one the app opens is stored.
  const child = await prisma.thread.create({ data: { channelId: home.channelId, agentId: pa.id,
    startedByUserId: h.ids.users.member, title: 'Decision emails' } })
  await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxPersonal }, data: { status: 'active' } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: h.ids.mailboxPersonal, agentId: pa.id,
    organizationId: h.ids.organizationId, grantedByUserId: h.ids.users.member } })
  // "Post it here" without a thread is the caller's to fix: a 400 naming the field, never a 500.
  const hereless = await h.app.inject({ method: 'POST', url: '/api/v1/workflows/agents/' + pa.id + '/email-trigger', payload: {
    account: { kind: 'mailbox', id: h.ids.mailboxPersonal }, name: 'Private canonical review', conversation: 'here',
  } })
  assert.equal(hereless.statusCode, 400, hereless.body)
  assert.equal(hereless.json().error.code, 'TRIGGER_CONFIG_REFUSED')
  assert.equal(hereless.json().error.field, 'targetThreadId')
  const created = await h.app.inject({ method: 'POST', url: '/api/v1/workflows/agents/' + pa.id + '/email-trigger', payload: {
    account: { kind: 'mailbox', id: h.ids.mailboxPersonal }, name: 'Private canonical review',
    instructions: 'Read these decisions and ask before sharing anything.', replyBehavior: 'review',
    targetChannelId: home.channelId, targetThreadId: child.id,
  } })
  assert.equal(created.statusCode, 200, created.body)
  const canonical = created.json().data.trigger
  assert.equal(canonical.targetThreadId, child.id, 'HTTP setup preserves this exact private conversation')
  assert.deepEqual(canonical.config.emailSource, { version: 1,
    account: { kind: 'mailbox', id: h.ids.mailboxPersonal } })
  const launchOrigin = { organizationId: h.ids.organizationId, teamId: h.ids.team, userId: h.ids.users.member }
  const trigger = await createAgentTrigger(prisma, pa.id, { type: 'event', name: 'Legacy business notification',
    targetChannelId: home.channelId, targetThreadId: child.id,
    config: { events: ['comms.email.received'], filter: { connectionId: h.ids.mailboxPersonal, source: 'mailbox' },
      prompt: 'Preserve this notification.' } },
    { authorUserId: h.ids.users.member, launchOrigin: launchOrigin as never })
  assert.ok(trigger)
  const owned = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/agents/' + pa.id + '/triggers' })
  assert.equal(owned.statusCode, 200, owned.body)
  assert.equal(owned.json().data.length, 2)
  assert.ok(owned.json().data.every((row: { targetThreadId: string }) => row.targetThreadId === child.id),
    'a member reads their own private PA destination')
  const detail = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/triggers/' + trigger.id })
  assert.equal(detail.statusCode, 200, detail.body)
  assert.equal(detail.json().data.config.emailSource, undefined, 'legacy read never adopts stamped sending authority')
  const history = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/triggers/' + trigger.id + '/history' })
  assert.equal(history.statusCode, 200, history.body)
  assert.deepEqual(history.json().data, [])
  const activity = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/agents/' + pa.id + '/triggers/activity' })
  assert.equal(activity.statusCode, 200, activity.body)
  for (const suffix of ['', '/history', '/email-replies']) {
    const ownCanonical = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/triggers/' + canonical.id + suffix })
    assert.equal(ownCanonical.statusCode, 200, ownCanonical.body)
  }
  h.as('other')
  await prisma.teamMember.create({ data: { teamId: h.ids.team, userId: h.ids.users.other } })
  const foreign = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/triggers/' + trigger.id })
  assert.equal(foreign.statusCode, 404, 'another current team member cannot read this private watch')
  const foreignHistory = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/triggers/' + trigger.id + '/history' })
  assert.equal(foreignHistory.statusCode, 404)
  for (const suffix of ['', '/history', '/email-replies']) {
    const foreignCanonical = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/triggers/' + canonical.id + suffix })
    assert.equal(foreignCanonical.statusCode, 404, 'another owner cannot read the source-stamped private watch')
  }
  const foreignList = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/agents/' + pa.id + '/triggers' })
  assert.equal(foreignList.statusCode, 200, foreignList.body)
  assert.deepEqual(foreignList.json().data, [])
  const foreignActivity = await h.app.inject({ method: 'GET', url: '/api/v1/workflows/agents/' + pa.id + '/triggers/activity' })
  assert.equal(foreignActivity.statusCode, 200, foreignActivity.body)
  assert.deepEqual(foreignActivity.json().data, [])

  // Nobody answers for email access now: the rule's author hears so, and to anyone else the rule is still absent.
  // A canonical emailSource watch has a separate reader. Exercise the stored
  // mailboxRouting rules used by mail automations for both kinds of agent.
  const { organizationId, team, users, agentShared } = h.ids
  const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: team } })
  const dm = await ensureSharedAgentDm(prisma, {
    agentId: agentShared, agentName: 'Scout', organizationId, teamId: team, projectId, userId: users.member,
  })
  const otherMailbox = await prisma.mailboxConnection.create({ data: {
    organizationId, address: 'other@example.test', username: 'other@example.test', status: 'active',
    createdByUserId: users.other, ownerUserId: users.other, label: 'Other',
    imapHost: 'imap.example.test', smtpHost: 'smtp.example.test', smtpPort: 587, imapPort: 993,
  } })
  const makeRule = (userId: string, accountId: string, agentId = agentShared, targetChannelId = dm) =>
    prisma.agentTrigger.create({ data: {
      agentId, type: 'event', targetChannelId,
      config: { createdByUserId: userId, authorUserId: userId,
        mailboxRouting: { accountId, teamId: team, source: 'mailbox' } },
    } })
  const personal = await makeRule(users.member, h.ids.mailboxPersonal, pa.id, home.channelId)
  const page = (id: string) => h.app.inject({ method: 'GET', url: '/api/v1/workflows/triggers/' + id })
  directRoomOnly = true
  for (const suffix of ['', '/history']) {
    h.as('other')
    assert.equal((await page(personal.id + suffix)).statusCode, 404)
    h.as('member')
    const response = await page(personal.id + suffix)
    assert.equal(response.statusCode, 200, response.body)
  }
  const own = { agentId: pa.id, id: personal.id }
  const shared = await makeRule(users.member, h.ids.mailboxPersonal)
  const unrelated = await makeRule(users.other, otherMailbox.id)
  const ordinary = await prisma.agentTrigger.create({ data: { type: 'scheduled', agentId: agentShared,
    targetChannelId: dm, config: { createdByUserId: users.member, authorUserId: users.member } } })
  const onShared = { agentId: agentShared, id: shared.id }
  const externalOrgId = 'org-' + organizationId
  const externalTeamId = 'team-' + team
  const people = [users.member, users.other].map(id => ({ id, name: 'Reader', role: 'member' as const }))
  await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId } })
  await prisma.team.update({ where: { id: team }, data: { externalOrgId, externalTeamId, name: null } })
  for (const { id } of people) {
    await prisma.user.update({ where: { id }, data: { uoaSub: 'uoa-' + id, displayName: null, email: null } })
  }
  const authority = await createCanonicalUoaAuthorityFixture(prisma,
    { externalOrgId, teams: [{ externalTeamId, name: 'Support' }] }, people)
  t.after(() => authority.close())
  const reachWithAuthorityDown = async (userId: string) => {
    // The request is admitted. Only a fresh preparation for mail access fails.
    const live = authority.humanAuthority
    let down = false
    const admission: HumanAuthorityAdmission = Object.assign((scope: Parameters<typeof live>[0]) => live(scope), {
      consume: live.consume,
      prepare: async (...asked: Parameters<typeof live.prepare>): ReturnType<typeof live.prepare> =>
        down ? { decision: { status: 'unavailable' } } : live.prepare(...asked),
    })
    const { actorContext } = await prepareActorHumanAuthority(admission, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId, teamId: team }, actionContext: { requestId: 'mail-rule',
        uoaIdentity: authority.identityFor(userId, externalTeamId) } }))
    assert.ok(actorContext)
    down = true
    hosted = actorContext
    for (const rule of [own, onShared]) {
      assert.ok(await resolveAgentTriggerHolder(prisma, actorContext, rule.agentId))
      const list = async () => {
        const visible = await mailRoutingTriggerVisibility(prisma, { organizationId, teamId: team, userId },
          { id: rule.id }, actorContext)
        return await prisma.agentTrigger.count({ where: { AND: [rule, visible] } }) > 0
      }
      const reads = [list, () => isAgentTriggerAccessibleToActor(prisma, actorContext, rule)]
      for (const read of reads) {
        if (userId === users.other) assert.equal(await read(), false)
        else await assert.rejects(read(), (error: unknown) =>
          error instanceof EmailTriggerSetupError && error.status === 503 && error.code === 'EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE')
      }
    }
  }
  await reachWithAuthorityDown(users.other)
  await reachWithAuthorityDown(users.member)
  for (const suffix of ['', '/history']) {
    const readable = await page(ordinary.id + suffix)
    assert.equal(readable.statusCode, 200, readable.body)
    assert.equal((await page(unrelated.id + suffix)).statusCode, 404)
    assert.equal((await page(shared.id + suffix)).statusCode, 503)
    assert.equal((await page(personal.id + suffix)).statusCode, 503)
  }
  // On any agent, whose mailbox a rule reads is known without that authority.
  const stored = personal
  const mailboxFor = (userId: string) => mailRoutingRuleMailbox(prisma,
    { organizationId: h.ids.organizationId, teamId: h.ids.team, userId }, stored)
  assert.equal((await mailboxFor(h.ids.users.member))?.accountId, h.ids.mailboxPersonal)
  assert.equal(await mailboxFor(h.ids.users.other), null)
})

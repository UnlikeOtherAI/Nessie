import assert from 'node:assert/strict'
import test from 'node:test'
import { emailTriggerReplyConsent } from '../src/email-trigger-reply-consent.js'
import { prepareEmailTriggerReplyDispatch } from '../src/email-trigger-reply-dispatch-authority.js'
import { claimEmailTriggerReplyOwner } from '../src/email-trigger-reply-owner.js'
import { emailReplyFixture } from './email-trigger-reply-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('owner consent binds exact saved work, fresh membership, destination and future receiver delivery', async t => {
  const f = await emailReplyFixture(t)
  const input = { senderAccount: f.source.senderAccount, projectId: f.project.id }
  const before = await f.createRun()
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, before))
  const pending = await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'request', input })
  assert.equal(pending.requests[0]?.state, 'pending')
  assert.equal(pending.requests[0]?.scope.instructions, f.config.prompt)
  assert.equal(pending.requests[0]?.scope.projectId, f.project.id)
  assert.deepEqual(Object.keys(pending.requests[0]!.scope).sort(), [
    'version', 'agentId', 'account', 'accountAddress', 'senderAccount', 'senderAddress',
    'targetChannelId', 'targetThreadId', 'instructions', 'projectId',
  ].sort(), 'the review response contains only its public allowlist, never identity, revisions or route hashes')
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, before), 'requesting is not approval')
  const consentId = pending.requests[0]!.id
  const agent = { ...f.actor, actionContext: { ...f.actor.actionContext, agentId: f.agent.id } }
  assert.equal((await emailTriggerReplyConsent(f.prisma, agent, f.trigger.id)).canApprove, false)
  await assert.rejects(emailTriggerReplyConsent(f.prisma, agent, f.trigger.id,
    { kind: 'approve', consentId, duration: '10m' }))
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'approve', consentId, duration: '10m' })
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, before), 'old deliveries cannot borrow a new grant')
  const run = await f.createRun()
  assert.equal((await prepareEmailTriggerReplyDispatch(f.prisma, run)).scope.accountAddress, f.mailbox.address)
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, { ...run, interactive: true }))
  const sourceRun = await f.prisma.run.findUniqueOrThrow({ where: { id: run.runId } })
  assert.equal(sourceRun.principalUserId, null, 'a real private PA trigger uses the ordinary private slot')
  await f.prisma.run.update({ where: { id: run.runId }, data: { principalUserId: f.other.id } })
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, run), 'a conflicting presence principal is refused')
  await f.prisma.run.update({ where: { id: run.runId }, data: { principalUserId: null } })
  await f.prisma.agentTriggerDelivery.update({ where: { id: sourceRun.triggerDeliveryId! }, data: { source: 'api.events' } })
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, run), 'a manual event cannot mint receiver provenance')
  await f.prisma.agentTriggerDelivery.update({ where: { id: sourceRun.triggerDeliveryId! }, data: { source: 'mailbox.events' } })
  const foreign = { ...f.actor, actor: { ...f.actor.actor, actorId: f.other.id as typeof f.actor.actor.actorId } }
  await assert.rejects(emailTriggerReplyConsent(f.prisma, foreign, f.trigger.id))
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.team.id, userId: f.owner.id } } })
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, run), 'current selected-team entitlement is required')
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.owner.id } })
  await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: {
    config: { ...f.config, prompt: 'Different instructions' } } })
  assert.equal((await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id)).requests[0]?.state, 'unavailable')
  await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, run))
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'revoke', consentId })
  assert.equal((await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id)).requests[0]?.state, 'revoked')
})

dbTest('in the routine\'s own conversation the consent holds for its fire and continuation, and only there',
  async t => {
    const f = await emailReplyFixture(t)
    const input = { senderAccount: f.source.senderAccount, projectId: f.project.id }
    const pending = await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'request', input })
    await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id,
      { kind: 'approve', consentId: pending.requests[0]!.id, duration: '10m' })
    // The occurrence was given the routine's own conversation, not the watch's target (D1).
    const own = await f.prisma.thread.create({ data: { channelId: f.channel.id, agentId: f.agent.id } })
    const fire = await f.createRun({}, { threadId: own.id, runThreadId: own.id })
    assert.equal((await prepareEmailTriggerReplyDispatch(f.prisma, fire)).scope.accountAddress, f.mailbox.address,
      'held where its occurrence runs, though the consent names the target')
    const continued = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: own.id,
      triggerId: f.trigger.id, continuationOfRunId: fire.runId } })
    assert.equal((await prepareEmailTriggerReplyDispatch(f.prisma, { ...fire, runId: continued.id }))
      .scope.accountAddress, f.mailbox.address, 'a continuation holds its root receipt there too')
    await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, await f.createRun({}, { threadId: own.id })),
      'a fire whose occurrence names no thread compares with the target, which this is not')
    const strayed = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
      triggerId: f.trigger.id, continuationOfRunId: fire.runId } })
    await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, { ...fire, runId: strayed.id, threadId: f.thread.id }),
      'a continuation in the target whose ancestry is elsewhere is refused, not compared with the target')
    await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: {
      config: { ...f.config, prompt: 'Different instructions' } } })
    await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, fire), 'changed instructions break it there too')
  })

dbTest('final dispatch rechecks revocation and sender registration after permission preparation', async t => {
  const f = await emailReplyFixture(t)
  const request = await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'request',
    input: { senderAccount: f.source.senderAccount } })
  const consentId = request.requests[0]!.id
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'approve', consentId, duration: '10m' })
  const prepared = await prepareEmailTriggerReplyDispatch(f.prisma, await f.createRun())
  await f.prisma.mailboxConnection.update({ where: { id: f.mailbox.id }, data: { mailAutomationSettings: {
    version: 1, teams: { [f.team.id]: { defaultAction: f.agent.id, folderActions: {}, routingTriggerIds: {} } },
  } } })
  const selected = await prepareEmailTriggerReplyDispatch(f.prisma, await f.createRun())
  assert.equal(await selected.authorizeDispatch(async () => 'still authorized'), 'still authorized')
  await f.prisma.mailboxConnection.update({
    where: { id: f.correspondent.id }, data: { ownershipRevision: { increment: 1 } },
  })
  let providerWrites = 0
  await assert.rejects(prepared.authorizeDispatch(async () => { providerWrites++ }))
  assert.equal(providerWrites, 0)
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'revoke', consentId })
  await assert.rejects(prepared.authorizeDispatch(async () => { providerWrites++ }))
  assert.equal(providerWrites, 0)
})


dbTest('a private provider conversation can only be taken over when the previous consent ends', async t => {
  const f = await emailReplyFixture(t)
  const pending = await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'request',
    input: { senderAccount: f.source.senderAccount } })
  const consentId = pending.requests[0]!.id
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'approve', consentId, duration: '10m' })
  const permission = await prepareEmailTriggerReplyDispatch(f.prisma, await f.createRun())
  const replacement = await f.prisma.agentTrigger.create({ data: { type: 'event', agentId: f.agent.id } })
  const contender = { ...permission, triggerId: replacement.id }
  const conversation = 'original@example.test'
  const assertOriginalOwner = await claimEmailTriggerReplyOwner(f.prisma, permission, conversation)
  await assert.rejects(claimEmailTriggerReplyOwner(f.prisma, contender, conversation))
  await emailTriggerReplyConsent(f.prisma, f.actor, f.trigger.id, { kind: 'revoke', consentId })
  const assertReplacement = await claimEmailTriggerReplyOwner(f.prisma, contender, conversation)
  await assert.rejects(f.prisma.$transaction(assertOriginalOwner))
  await f.prisma.$transaction(assertReplacement)
  f.markSuccessful()
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { createNativeKnowledgeProvider, ensureMyDocsSpace } from '@nessie/knowledge'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { PERSON_MESSAGE_AUTHORSHIP, type AuthorizedActionContext } from '@nessie/schemas'
import { consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot,
  resolveTeamMemberDisclosureViewer } from '@nessie/team-admin'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import { handleAnnouncementReminders } from '../../worker/src/control/announcement-reminders.js'
import { registerKnowledgeShareRoutes } from '../src/routes/knowledge-shares.js'
import type { KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createThreadMessage } from '../src/services/message-create.js'
import { getConfirmationStatus, requestConfirmationReminders } from '../src/services/announcement-confirmations.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bound page shares use the real sharer roster and recipient product grants without identity mirrors', async t => {
  const f = await commsSourceFixture(t)
  const author = await f.identity(0)
  const owner = f.people[0]!
  const recipient = f.people[1]!
  const transport = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const response = await transport(input, init)
    const url = new URL(input instanceof Request ? input.url : input.toString())
    if (!url.pathname.endsWith('/members') || response.status !== 200) return response
    const body = await response.json() as { data: { subject: string; orgRole: string | null }[] }
    for (const member of body.data) if (member.subject === recipient.uoaSub && member.orgRole !== null) {
      member.orgRole = 'member'
    }
    return Response.json(body)
  })
  const team = await f.prisma.team.findUniqueOrThrow({ where: { id: f.team.id } })
  await f.prisma.project.update({ where: { id: team.projectId }, data: { teamId: team.id } })
  await seedDefaultPolicies(f.prisma, f.org.id, owner.id)
  const personal = await ensureMyDocsSpace(f.prisma, { organizationId: f.org.id,
    projectId: team.projectId, teamId: team.id, userId: owner.id })
  const page = await f.prisma.knowledgePage.create({ data: { organizationId: f.org.id,
    spaceId: personal.spaceId, projectId: team.projectId, userId: owner.id,
    title: 'Personal document', createdBy: owner.id, visibility: 'private' } })
  await f.prisma.knowledgePageVersion.create({ data: { pageId: page.id,
    versionNumber: 1, authorType: 'user', authorId: owner.id, body: 'Product notes',
    basisScopes: { create: { organizationId: f.org.id, scopeType: 'project', scopeId: team.projectId } } } })
  const snapshot = await prepareTeamMembershipSnapshot(f.prisma, author.actor, f.deps.assuranceResolver)
  const before = f.requests()
  await f.transaction(async tx => {
    assert.ok((await consumeTeamMembershipSnapshot(tx, snapshot, {
      organizationId: f.org.id, teamId: team.id })).some(member => member.userId === recipient.id))
    const viewer = await resolveTeamMemberDisclosureViewer(tx, snapshot, {
      organizationId: f.org.id, teamId: team.id, userId: recipient.id })
    assert.equal(viewer.kind, 'user')
  })
  assert.equal(f.requests(), before, 'audience consumption cannot perform HTTP under locks')
  let current = author.actor
  const app = Fastify()
  t.after(() => app.close())
  registerKnowledgeShareRoutes(app, { prisma: f.prisma,
    knowledgeProvider: createNativeKnowledgeProvider(f.prisma), humanAuthority: f.deps.humanAuthority,
    uoaReadDeps: { assuranceResolver: f.deps.assuranceResolver },
    requireActorContext: () => current,
  } as unknown as KnowledgeRouteDeps)
  const share = (userId: string) => app.inject({ method: 'POST',
    url: `/api/knowledge-base/pages/${page.id}/shares`, payload: { granteeUserId: userId } })
  const restricted = await share(recipient.id)
  assert.equal(restricted.statusCode, 403, restricted.body)
  assert.equal(restricted.json().error.code, 'SHARE_SOURCE_RESTRICTED')
  await f.prisma.projectMember.create({ data: { projectId: team.projectId, userId: recipient.id, role: 'member' } })
  const granted = await share(recipient.id)
  assert.equal(granted.statusCode, 201, granted.body)
  assert.equal(await f.prisma.uoaAssuranceCredential.count({ where: { subject: recipient.uoaSub! } }), 0,
    'the recipient is a canonical roster fact, never an impersonated authentication')
  f.inactive.add(f.people[2]!.id)
  const removed = await share(f.people[2]!.id)
  assert.equal(removed.statusCode, 404, removed.body)
  const replacement = await f.identity(0)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: author.proof }, data: { revokedAt: new Date() } })
  const denied = await share(recipient.id)
  assert.equal(denied.statusCode, 403, denied.body)
  current = replacement.actor
  const renewed = await share(recipient.id)
  assert.equal(renewed.statusCode, 200, renewed.body)
  f.setUnavailable()
  const unavailable = await share(recipient.id)
  assert.equal(unavailable.statusCode, 503, unavailable.body)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: team.id } }), 0)
})

databaseTest('bound reminders retain original administrator proof and exact canonical recipients', async t => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  const sender = f.people[0]!
  const recipient = f.people[1]!
  const team = await f.prisma.team.findUniqueOrThrow({ where: { id: f.team.id } })
  await f.prisma.project.update({ where: { id: team.projectId }, data: { teamId: team.id } })
  const room = await f.prisma.channel.create({ data: { organizationId: f.org.id,
    projectId: team.projectId, teamId: team.id, label: 'Notices', slug: `notices-${randomUUID()}`,
    visibility: 'public', adminOnlyPosting: true, mandatoryAnnouncements: true,
    members: { create: { userId: sender.id } } } })
  const thread = await f.prisma.thread.create({ data: { channelId: room.id } })
  const createReminder = async (actor: AuthorizedActionContext = original.actor) => {
    const current = await consumeActorHumanAuthority(f.prisma, actor)
    assert.equal(current.status, 'allowed')
    assert.ok(current.status === 'allowed' && current.entitlements.kind === 'uoa')
    actor.actor.roles = [current.entitlements.organizationRole]
    const result = await createThreadMessage(f.prisma, { actorContext: actor, threadId: thread.id,
      userId: sender.id, content: 'Please confirm', requiresConfirmation: true, authorship: PERSON_MESSAGE_AUTHORSHIP })
    assert.equal(result.kind, 'created')
    assert.ok(result.kind === 'created')
    const message = result.message
    assert.ok(await requestConfirmationReminders(f.prisma, actor, message.id))
    const receipt = await f.prisma.announcementDelivery.findFirstOrThrow({ where: {
      messageId: message.id, recipientUoaSub: recipient.uoaSub } })
    return { message, receipt }
  }
  const deps = { prisma: f.prisma, realtimeTransport: null, humanAuthorityAdmission: f.deps.humanAuthority }
  const first = await createReminder()
  const initialStatus = await getConfirmationStatus(f.prisma, original.actor, first.message.id)
  assert.ok(initialStatus && !initialStatus.forbidden)
  assert.equal(initialStatus.canRemind, true)
  assert.equal(initialStatus.unseen.length, 2)
  assert.ok(initialStatus.unseen.every(person => person.displayName === null))
  await handleAnnouncementReminders(deps, { messageId: first.message.id,
    organizationId: f.org.id, senderUserId: sender.id, sourceActorContext: original.origin })
  const delivered = await f.prisma.announcementDelivery.findUniqueOrThrow({ where: { id: first.receipt.id } })
  assert.ok(delivered.reminderMessageId)
  const replacement = await f.identity(0)
  const held = await createReminder()
  await f.prisma.uoaAssuranceCredential.update({ where: { id: original.proof }, data: { revokedAt: new Date() } })
  await handleAnnouncementReminders(deps, { messageId: held.message.id,
    organizationId: f.org.id, senderUserId: sender.id, sourceActorContext: original.origin })
  assert.equal((await f.prisma.announcementDelivery.findUniqueOrThrow({
    where: { id: held.receipt.id } })).reminderMessageId, null)
  await handleAnnouncementReminders(deps, { messageId: held.message.id,
    organizationId: f.org.id, senderUserId: sender.id, sourceActorContext: replacement.origin })
  assert.ok((await f.prisma.announcementDelivery.findUniqueOrThrow({
    where: { id: held.receipt.id } })).reminderMessageId)
  const removed = await createReminder(replacement.actor)
  f.inactive.add(recipient.id)
  await handleAnnouncementReminders(deps, { messageId: removed.message.id,
    organizationId: f.org.id, senderUserId: sender.id, sourceActorContext: replacement.origin })
  assert.equal((await f.prisma.announcementDelivery.findUniqueOrThrow({
    where: { id: removed.receipt.id } })).reminderError, 'Recipient is no longer in scope')
  const currentStatus = await getConfirmationStatus(f.prisma, replacement.actor, removed.message.id)
  assert.ok(currentStatus && !currentStatus.forbidden)
  assert.deepEqual(currentStatus.unseen.map(person => person.id), [f.people[2]!.uoaSub])
  const jobs = await f.prisma.queueJob.findMany({ where: { payload: { path: ['organizationId'], equals: f.org.id } },
    select: { id: true } })
  await f.prisma.queueJob.deleteMany({ where: { id: { in: jobs.map(job => job.id) } } })
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: team.id } }), 0)
})

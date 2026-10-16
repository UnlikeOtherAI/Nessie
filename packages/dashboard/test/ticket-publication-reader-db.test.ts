import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { canAccessAttachment, canReadRunExecutorImages, isRelinkableAttachment } from '../src/index.js'
import { seedTicketPublication } from '../../team-admin/test/ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('executor image staging uses a fresh exact reader proof without inventing a human assertion', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  await s.prisma.runBasisScope.create({ data: { organizationId: s.org.id, runId: s.run.id,
    scopeType: 'agent', scopeId: s.agent.id } })
  const decision = await resolveLiveEntitlementDecision(s.prisma, {
    organizationId: s.org.id, userId: s.user.id, allowStoredIdentity: true,
  })
  assert.equal(decision.status, 'allowed')
  if (decision.status !== 'allowed') throw new Error('Fixture owner is unavailable')
  const reader = { organizationId: s.org.id, userId: s.user.id, teamId: s.team.id,
    runId: s.run.id, uoaIdentity: undefined, liveEntitlements: decision.entitlements }
  assert.equal(await canReadRunExecutorImages(s.prisma, reader), true)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, userId: randomUUID() }), false)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, organizationId: randomUUID() }), false)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, teamId: randomUUID() }), false)
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, liveEntitlements: {
    kind: 'uoa', organizationId: s.org.id, userId: s.user.id, organizationRole: 'owner',
    teamIds: [], teamRoles: {},
  } }), false, 'an organization owner proof cannot substitute for selected-team membership')
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  const revoked = await resolveLiveEntitlementDecision(s.prisma, {
    organizationId: s.org.id, userId: s.user.id, allowStoredIdentity: true,
  })
  assert.equal(revoked.status, 'denied')
  assert.equal(await canReadRunExecutorImages(s.prisma, { ...reader, liveEntitlements: { kind: 'denied' } }), false)
})

dbTest('account browser images inherit the exact run disclosure boundary and cannot be re-linked', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  await s.prisma.runBasisScope.create({ data: { organizationId: s.org.id, runId: s.run.id,
    scopeType: 'agent', scopeId: s.agent.id } })
  const decision = await resolveLiveEntitlementDecision(s.prisma, {
    organizationId: s.org.id, userId: s.user.id, allowStoredIdentity: true,
  })
  assert.equal(decision.status, 'allowed')
  if (decision.status !== 'allowed') throw new Error('Fixture owner is unavailable')
  const attachment = await s.prisma.attachment.create({ data: {
    organizationId: s.org.id, uploaderId: s.user.id, kind: 'image', mime: 'image/png',
    filename: 'browser-screenshot.png', sizeBytes: 3n, storageKey: `tool-image-test/${randomUUID()}`,
  } })
  await s.prisma.toolImageAttachment.create({ data: {
    attachmentId: attachment.id, organizationId: s.org.id, toolCallId: 'screenshot-call',
    runs: { create: { runId: s.run.id, toolCallId: 'screenshot-call' } },
  } })
  const resumedRun = await s.prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id,
    status: 'waiting_input' } })
  await s.prisma.runBasisScope.create({ data: { organizationId: s.org.id, runId: resumedRun.id,
    scopeType: 'agent', scopeId: s.agent.id } })
  await s.prisma.toolImageAttachmentRun.create({ data: { attachmentId: attachment.id,
    runId: resumedRun.id, toolCallId: 'resumed-image-read' } })
  await s.prisma.toolImageAttachmentRun.delete({ where: { attachmentId_runId: {
    attachmentId: attachment.id, runId: s.run.id,
  } } })
  const reader = { organizationId: s.org.id, teamId: s.team.id, userId: s.user.id,
    uoaIdentity: undefined, liveEntitlements: decision.entitlements }
  assert.equal(await canAccessAttachment(s.prisma, attachment, reader), true,
    'an explicitly linked same-thread continuation can re-read the stored screenshot')
  assert.equal(await canAccessAttachment(s.prisma, attachment, { ...reader, teamId: randomUUID() }), false)
  assert.equal(await canAccessAttachment(s.prisma, attachment, { ...reader, userId: randomUUID() }), false)
  assert.equal(await isRelinkableAttachment(s.prisma, attachment), false)
  await s.prisma.run.delete({ where: { id: resumedRun.id } })
  assert.equal(await canAccessAttachment(s.prisma, attachment, reader), false,
    'after every run grant is deleted the retained attachment stays inaccessible even to its uploader')
  assert.equal(await isRelinkableAttachment(s.prisma, attachment), false,
    'deleting the run never turns its screenshot into a publishable upload')
})

dbTest('ticket attachments retain local organization-admin reach inside the selected team', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { role: 'owner' } })
  const privateProject = await s.prisma.project.create({ data: {
    organizationId: s.org.id, teamId: s.team.id, name: 'Unshared project in selected team',
  } })
  const privateTask = await s.prisma.task.create({ data: {
    organizationId: s.org.id, projectId: privateProject.id, title: 'Admin-visible task', purpose: 'Fixture',
  } })
  const attachment = {
    id: randomUUID(), organizationId: s.org.id, messageId: null, knowledgePageId: null,
    emailMessageId: null, commsMessageId: null, taskId: privateTask.id,
    executorCommandId: null, uploaderId: null,
  }
  assert.equal(await canAccessAttachment(s.prisma, attachment, {
    organizationId: s.org.id, teamId: s.team.id, userId: s.user.id,
  }), true, 'an active local owner retains the existing selected-team admin grant')
  assert.equal(await canAccessAttachment(s.prisma, attachment, {
    organizationId: s.org.id, teamId: randomUUID(), userId: s.user.id,
  }), false, 'local organization administration cannot cross the selected-team boundary')
})

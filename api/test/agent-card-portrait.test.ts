import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AGENT_AVATAR_BACKGROUND_COLORS, AGENT_PORTRAIT_DRAW_TOPIC, portraitCardJobKey } from '@nessie/schemas'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { ensurePersonalAssistantHome } from '@nessie/team-admin'

import { loadPersonalAssistantStateRecord } from '../src/services/personal-assistant-state.js'
import { appFor, cleanupWaitingCard, press, queuedKeys, seedWaitingCard } from './agent-card-waiting-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const portraitSpec = {
  schemaVersion: 1,
  title: 'What would you like me to look like?',
  blocks: [{ type: 'portrait', locked: false, styles: ['photo', 'illustrated', 'character', 'abstract'] }],
  actions: [
    { key: 'generate', label: 'Generate avatar', style: 'primary', submits: true },
    { key: 'default', label: 'Use default', style: 'secondary', submits: false },
  ],
}

const fixture = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, { otherPerson: true, spec: portraitSpec })
  const { organization, team, user, other } = seed
  assert.ok(other)
  const app = appFor(prisma, seed, [])
  t.after(async () => {
    await app.close()
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: portraitCardJobKey(seed.card.id) } })
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  const assistant = await prisma.agent.create({ data: {
    organizationId: organization.id, name: 'Personal Assistant', systemManaged: true, agentKind: 'personal_assistant',
    delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
  } })
  await prisma.agentCard.update({
    where: { id: seed.card.id },
    data: { waitRunId: null, resumeState: undefined, portraitRequest: {
      targetAgentId: assistant.id, targetName: assistant.name, personal: true, self: false, teamId: team.id,
    } },
  })
  return { prisma, seed, app, assistant, organization, team, user, other }
}

databaseTest('a portrait press claims once and queues the exact choice for the responder without waking an agent', async (t) => {
  const { app, seed, prisma, other } = await fixture(t)
  const invalid = await press(app, seed, { actionKey: 'generate', values: { portraitStyle: 'abstract', gender: 'woman' } })
  assert.equal(invalid.statusCode, 422, invalid.body)

  const otherApp = appFor(prisma, { ...seed, actorContext: {
    ...seed.actorContext, actor: { ...seed.actorContext.actor, actorId: other.id },
  } }, [])
  t.after(() => otherApp.close())
  const denied = await press(otherApp, seed, { actionKey: 'default' })
  assert.equal(denied.statusCode, 403, denied.body)

  const values = { portraitStyle: 'photo', gender: 'woman', hairColour: 'black', skinColour: 'deep' }
  const results = await Promise.all(Array.from({ length: 2 }, () => press(app, seed, { actionKey: 'generate', values })))
  assert.deepEqual(results.map((response) => response.statusCode).sort(), [200, 409], results.map((r) => r.body).join('\n'))
  const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })
  assert.deepEqual(card.resolutionValues, values)
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: portraitCardJobKey(card.id) } })
  assert.equal(job.topic, AGENT_PORTRAIT_DRAW_TOPIC)
  assert.equal((job.payload as { billing: { userId: string } }).billing.userId, seed.user.id)
  assert.deepEqual(await queuedKeys(prisma, seed), [])
})

databaseTest('Use default clears only the responder’s Personal Assistant portrait and skips the draw', async (t) => {
  const { app, seed, prisma, assistant, organization, team, user, other } = await fixture(t)
  const createPortrait = async (userId: string) => {
    const attachment = await prisma.attachment.create({ data: {
      organizationId: organization.id, uploaderId: userId, kind: 'image', mime: 'image/png',
      sizeBytes: 1, filename: 'portrait.png', storageKey: `portrait-${userId}`,
    } })
    await prisma.agentPortrait.create({
      data: {
        ownerKind: 'personal_assistant',
        ownerId: organization.id,
        memberKey: userId,
        style: 'default',
        attachmentId: attachment.id,
        backgroundColor: AGENT_AVATAR_BACKGROUND_COLORS[0],
      },
    })
    await ensurePersonalAssistantHome(prisma, {
      agentId: assistant.id, organizationId: organization.id, teamId: team.id, userId,
    })
    return attachment
  }
  const ownImage = await createPortrait(user.id)
  const otherImage = await createPortrait(other.id)
  const scope = { organizationId: organization.id, teamId: team.id }
  assert.equal(await canAccessAttachment(prisma, ownImage, { ...scope, userId: other.id }), false)
  assert.equal(await isRelinkableAttachment(prisma, ownImage), false)

  const forViewer = (userId: string) => loadPersonalAssistantStateRecord(prisma, {
    ...seed.actorContext, actor: { ...seed.actorContext.actor, actorId: userId, actorType: 'user' },
  })
  assert.equal((await forViewer(user.id))?.agent?.avatarAttachmentId, ownImage.id)
  assert.equal((await forViewer(other.id))?.agent?.avatarAttachmentId, otherImage.id)
  const reset = await press(app, seed, { actionKey: 'default' })
  assert.equal(reset.statusCode, 200, reset.body)
  assert.equal((await forViewer(user.id))?.agent?.avatarAttachmentId, undefined)
  assert.equal((await forViewer(other.id))?.agent?.avatarAttachmentId, otherImage.id)
  assert.equal(await prisma.queueJob.findUnique({ where: { idempotencyKey: portraitCardJobKey(seed.card.id) } }), null)
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { AGENT_AVATAR_BACKGROUND_COLORS, AgentPortraitCardRequestSchema, AuthorizedActionContextSchema } from '@nessie/schemas'

import { drawConfirmedPortrait } from '../../src/control/agent-portrait-card.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runAgentPortraitOfferTool } from '../../src/run/pa-tools/agent-portrait-offer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

const expectSingleDraw = async (t: TestContext, personal: boolean) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Portrait card' } })
  const person = await prisma.user.create({ data: { email: `portrait-${randomUUID()}@example.test` } })
  let notificationKey: string | undefined
  t.after(async () => {
    if (notificationKey) await prisma.queueJob.deleteMany({ where: { idempotencyKey: notificationKey } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: person.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Portraits' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Portraits' } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: person.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
  const agent = await prisma.agent.create({ data: personal ? {
    organizationId: organization.id, name: 'Personal Assistant', agentKind: 'personal_assistant', systemManaged: true,
    delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
  } : {
    organizationId: organization.id, name: 'Garden Helper', teamId: team.id, projectId: project.id,
    ownerUserId: person.id, visibility: 'private',
  } })
  const speakingAgent = await prisma.agent.create({ data: {
    organizationId: organization.id, name: 'Designer', teamId: team.id, projectId: project.id,
  } })
  const channel = await prisma.channel.create({ data: {
    organizationId: organization.id, teamId: team.id, projectId: project.id, label: 'Conversation', type: 'dm',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Conversation' } })
  const trigger = await prisma.message.create({ data: {
    content: `Can I choose a picture for ${agent.name}?`, userId: person.id, role: 'user',
    threadId: thread.id, metadata: { authorship: 'person' },
  } })
  const run = await prisma.run.create({ data: {
    agentId: speakingAgent.id, threadId: thread.id, status: 'running', triggerMessageId: trigger.id,
  } })
  const billing = { organizationId: organization.id, teamId: team.id, userId: person.id }
  const origin = AuthorizedActionContextSchema.parse({
    actionContext: { requestId: 'portrait-test' },
    actor: { actorId: person.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id, projectId: project.id },
  })
  const context = {
    prisma, actorContext: await admitLocalActor(prisma, origin), channel: { ...channel, owningTeamId: team.id }, run,
    agentId: speakingAgent.id, agentKind: 'shared', realtimeTransport: { publishWs: async () => {} },
    runContext: { agent: speakingAgent, run, channel, boundAgentIds: [speakingAgent.id],
      consumedSources: createConsumedSourceSink() },
  } as unknown as BuiltinToolRuntimeContext
  const offered = await runAgentPortraitOfferTool(context, { agentId: agent.id })
  assert.equal(offered.deliveredToConversation, true)
  const card = await prisma.agentCard.findFirstOrThrow({ where: { runId: run.id } })
  const request = { ...AgentPortraitCardRequestSchema.parse(card.portraitRequest), outcome: 'pending' }
  assert.deepEqual(card.respondentUserIds, [person.id])
  notificationKey = `push:mention:${card.messageId}`
  await prisma.agentCard.update({ where: { id: card.id }, data: {
    status: 'resolved', resolvedByUserId: person.id, resolvedActionKey: 'generate',
    portraitRequest: request, resolutionValues: { portraitStyle: 'illustrated', hairColour: 'grey' },
  } })
  const job = { cardId: card.id, kind: 'card' as const, origin }
  let drawings = 0
  const deps = {
    prisma, config: { model: {} }, ledgerIdentity: null,
    humanAuthorityAdmission: createUoaHumanAdmission(prisma, { uoaConfigured: false }),
    realtimeTransport: { publishWs: async () => {} },
    generateAvatar: async (input: Parameters<NonNullable<Parameters<typeof drawConfirmedPortrait>[0]['generateAvatar']>>[0]) => {
      drawings += 1
      assert.equal(input.appearance?.hairColour, 'grey')
      const image = {
        avatarBackgroundColor: AGENT_AVATAR_BACKGROUND_COLORS[0], avatarStyle: { preset: 'friendly-professionals' } as const,
      }
      const binding = await input.prepareStore?.(image)
      assert.ok(binding?.onStored)
      const attachment = await prisma.$transaction(async (tx) => {
        const row = await tx.attachment.create({ data: {
          organizationId: organization.id, uploaderId: person.id, sizeBytes: 1, filename: 'avatar.png',
          storageKey: randomUUID(), kind: 'image', mime: 'image/png',
        } })
        await binding.onStored!(tx, row, {})
        return row
      })
      return { ...image, avatarAttachmentId: attachment.id }
    },
  } as unknown as Parameters<typeof drawConfirmedPortrait>[0]
  await drawConfirmedPortrait(deps, billing, job)
  await drawConfirmedPortrait(deps, billing, job)
  assert.equal(drawings, 1)
  const portrait = await prisma.agentPortrait.findUnique({
    where: {
      ownerKind_ownerId_memberKey_style: {
        ownerKind: 'personal_assistant',
        ownerId: organization.id,
        memberKey: person.id,
        style: 'default',
      },
    },
  })
  const savedAgent = await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })
  if (personal) {
    assert.equal(portrait?.memberKey, person.id)
    assert.equal(savedAgent.avatarAttachmentId, null)
  } else {
    assert.equal(portrait, null)
    assert.ok(savedAgent.avatarAttachmentId)
  }

  await prisma.agentCard.update({ where: { id: card.id }, data: { portraitRequest: { ...request, started: true } } })
  await drawConfirmedPortrait(deps, billing, job)
  assert.equal(drawings, 1)
  const recovered = await prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })
  assert.equal(AgentPortraitCardRequestSchema.parse(recovered.portraitRequest).outcome, 'failed')
}

runDatabaseTest('a confirmed Personal Assistant portrait saves once and a recovered dispatch never draws again',
  (t) => expectSingleDraw(t, true))

runDatabaseTest('a confirmed portrait for a regular agent uses the local owner’s saved authority',
  (t) => expectSingleDraw(t, false))

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, hashJsonValue, isExplicitToolGranted, prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listAgentEmailSubscriptions, NessieRecruitError } from '@nessie/team-admin'

import { registerAgentEmailSubscriberPreviewRoutes } from '../src/routes/agent-email-subscriber-preview.js'
import { registerAgentEmailSubscriptionRoutes } from '../src/routes/agent-email-subscription.js'
import { setNessieRecruitAccess } from '../src/services/nessie-recruit-access.js'

/**
 * Atlas's emails (docs/standards/agent-email-subscribers.md): a parent allows
 * them, which turns Atlas's own mailbox on to send as that parent; without
 * email on the server nothing changes. Each person then switches the emails on
 * or off for themselves alone, only while the agent may send them, and only
 * for an agent of the team they stand in. An email that waits for a person's
 * Send is shown whole to that person and to nobody else.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const READY_EMAIL = {
  domain: 'mail.example.test',
  inboundBucket: 'inbound',
  sesRegion: 'eu-west-1',
  snsTopicArn: 'arn:aws:sns:eu-west-1:000000000000:inbound',
}

dbTest('a parent allows Atlas\'s emails and each person switches them for themselves', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `atlas-${randomUUID()}` } })
  const organizationId = organization.id
  const userIds: string[] = []
  try {
    const makeTeam = async (name: string) => {
      const project = await prisma.project.create({ data: { name, organizationId } })
      const team = await prisma.team.create({ data: { name, projectId: project.id } })
      await prisma.project.update({ data: { teamId: team.id }, where: { id: project.id } })
      return team
    }
    const home = await makeTeam('The Fernhills')
    const other = await makeTeam('Elsewhere')
    const person = async (role: 'admin' | 'member', teamIds: string[]) => {
      const user = await prisma.user.create({ data: { displayName: role, email: `${randomUUID()}@example.test` } })
      userIds.push(user.id)
      await prisma.organizationMember.create({ data: { organizationId, role, userId: user.id } })
      await prisma.teamMember.createMany({ data: teamIds.map((teamId) => ({ role, teamId, userId: user.id })) })
      return user
    }
    const parent = await person('admin', [home.id, other.id])
    const child = await person('member', [home.id])
    const atlas = await prisma.agent.create({ data: {
      name: 'Atlas', organizationId, ownerUserId: parent.id, recruitKey: 'atlas', teamId: home.id,
      toolPolicy: {}, visibility: 'team',
    } })
    // In the family chat, so every member of the family can reach it.
    const familyChat = await prisma.channel.create({ data: {
      label: 'Family', organizationId, projectId: home.projectId, slug: `family-${randomUUID()}`, teamId: home.id,
      type: 'standard', visibility: 'public',
    } })
    await prisma.agentBinding.create({ data: { agentId: atlas.id, channelId: familyChat.id } })

    const admission = createUoaHumanAdmission(prisma)
    const actorFor = async (userId: string, role: string, teamId = home.id): Promise<AuthorizedActionContext> => {
      const actor = {
        actionContext: { requestId: randomUUID() },
        actor: { actorId: userId, actorType: 'user', roles: [role] },
        // As a request carries it: a session tenant names no project.
        tenant: { organizationId, teamId },
      } as AuthorizedActionContext
      const prepared = await prepareActorHumanAuthority(admission, actor)
      assert.equal(prepared.decision.status, 'allowed')
      return prepared.actorContext ?? actor
    }
    const parentActor = await actorFor(parent.id, 'admin')
    const granted = async () => isExplicitToolGranted(
      (await prisma.agent.findUniqueOrThrow({ where: { id: atlas.id } })).toolPolicy, 'email_subscribers_send')

    // Without email on this server there is nothing to allow, and nothing changes.
    await assert.rejects(setNessieRecruitAccess({ humanAuthority: undefined, prisma }, parentActor,
      { access: 'email_subscribers', agentId: atlas.id, enabled: true }),
    (error) => error instanceof NessieRecruitError && error.code === 'RECRUIT_ACCESS_UNAVAILABLE')
    assert.equal(await granted(), false)
    assert.equal(await prisma.agentMailbox.count({ where: { agentId: atlas.id } }), 0)

    // With email, the parent's press turns Atlas's own address on to send, as them, and grants the tool.
    await setNessieRecruitAccess({ humanAuthority: undefined, mailbox: { emailConfig: READY_EMAIL as never }, prisma },
      parentActor, { access: 'email_subscribers', agentId: atlas.id, enabled: true })
    assert.equal(await granted(), true)
    const mailbox = await prisma.agentMailbox.findFirstOrThrow({ where: { agentId: atlas.id } })
    assert.equal(mailbox.enabled && mailbox.canSend, true)
    assert.equal((mailbox.inferenceOrigin as { userId?: string }).userId, parent.id)

    // Each person's own switch, through the route.
    const state = { actor: parentActor }
    const app = Fastify({ logger: false })
    registerAgentEmailSubscriptionRoutes(app, { config: { email: READY_EMAIL }, prisma,
      requireActorContext: () => state.actor } as never)
    const read = async () => (await app.inject({ method: 'GET', url: `/api/agents/${atlas.id}/email-subscription` }))
    const press = (subscribed: boolean, agentId = atlas.id) => app.inject({ method: 'PUT', payload: { subscribed },
      url: `/api/agents/${agentId}/email-subscription` })

    assert.deepEqual((await read()).json().data, { subscribed: false, unavailable: null })
    assert.equal((await press(true)).statusCode, 200)
    state.actor = await actorFor(child.id, 'member')
    assert.deepEqual((await read()).json().data, { subscribed: false, unavailable: null },
      'the parent\'s switch is not the child\'s')
    assert.equal((await press(true)).statusCode, 200)
    assert.deepEqual((await listAgentEmailSubscriptions(prisma, { agentId: atlas.id, teamId: home.id }))
      .map((row) => row.userId).sort(), [parent.id, child.id].sort())
    assert.equal((await press(false)).statusCode, 200)
    assert.deepEqual((await listAgentEmailSubscriptions(prisma, { agentId: atlas.id, teamId: home.id }))
      .map((row) => row.userId), [parent.id])

    // Standing in another team, Atlas is somebody else's agent: refused as an unknown one.
    state.actor = await actorFor(parent.id, 'admin', other.id)
    assert.equal((await press(true)).statusCode, 404)

    // Taken away, the switch cannot be turned on; the parent can still turn theirs off.
    state.actor = parentActor
    await setNessieRecruitAccess({ humanAuthority: undefined, prisma }, parentActor,
      { access: 'email_subscribers', agentId: atlas.id, enabled: false })
    assert.deepEqual((await read()).json().data, { subscribed: true, unavailable: 'not_granted' })
    state.actor = await actorFor(child.id, 'member')
    const refused = await press(true)
    assert.equal(refused.statusCode, 409)
    assert.equal(refused.json().error?.code, 'AGENT_EMAIL_UNAVAILABLE')
    state.actor = parentActor
    assert.equal((await press(false)).statusCode, 200)
    assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'agent_email_subscription', scopeId: atlas.id } }), 0)
    await app.close()

    // An email that waits for the parent's Send: the parent reads the email that would go, the child nothing.
    const args = { blocks: [{ text: 'Alicante, **£892** for all four.', type: 'Text' }],
      previewText: 'Alicante first', subject: 'Family holiday bargains' }
    const approval = await prisma.approvalRequest.create({ data: {
      action: 'tool.invoke', agentId: atlas.id, argsHash: hashJsonValue(args), channelId: familyChat.id,
      context: { externalDisclosureSources: [`user:${parent.id}`] }, continuationToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60 * 60_000), organizationId, reason: 'Review', requesterId: atlas.id,
      requiredApproverUserId: parent.id, resumeState: { args }, teamId: home.id, toolName: 'email_subscribers_send',
    } })
    const preview = Fastify({ logger: false })
    registerAgentEmailSubscriberPreviewRoutes(preview, { config: { api: { port: 5454 }, email: READY_EMAIL,
      mode: 'local' }, prisma, requireActorContext: () => state.actor } as never)
    const look = () => preview.inject({ method: 'GET',
      url: `/api/agent-email/approvals/${approval.id}/subscriber-email` })
    state.actor = parentActor
    const shown = await look()
    assert.equal(shown.statusCode, 200)
    const draft = shown.json().data
    assert.equal(draft.subject, 'Family holiday bargains')
    assert.equal(draft.mailboxAddress, mailbox.address)
    assert.match(draft.html, /£892/)
    assert.match(draft.html, /switched on emails from Atlas/)
    assert.deepEqual(draft.externalDisclosureSources, [], 'the card says why; scope ids are not shown')
    state.actor = await actorFor(child.id, 'member')
    assert.equal((await look()).statusCode, 404, 'only the reviewer reads the email')
    await prisma.approvalRequest.update({ data: { resumeState: { args: { ...args, subject: 'Changed' } } },
      where: { id: approval.id } })
    state.actor = parentActor
    assert.equal((await look()).statusCode, 409, 'a call that no longer matches what was asked is not shown')
    await preview.close()
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  }
})

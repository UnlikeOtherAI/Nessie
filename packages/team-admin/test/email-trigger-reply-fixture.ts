import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { ensurePersonalAssistantHome } from '../src/personal-assistant-home.js'

export const EMAIL_REPLY_TEST_KEY = 'email-trigger-reply-isolated-test-key'
export const emailReplyFixture = async (t: TestContext, options: { retainOnFailure?: boolean } = {}) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userIds: string[] = []
  let successful = !options.retainOnFailure
  t.after(async () => {
    try {
      if (!successful) {
        t.diagnostic(`Retained email-reply fixture: ${JSON.stringify({ organizationId, userIds })}`)
        return
      }
      await prisma.queueJob.deleteMany({ where: { OR: [
        { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId } },
        { payload: { path: ['organizationId'], equals: organizationId } },
      ] } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    } finally { await prisma.$disconnect() }
  })
  const org = await prisma.organization.create({ data: { id: organizationId, name: `email-reply-${randomUUID()}` } })
  const owner = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Owner' } })
  userIds.push(owner.id)
  const other = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Other' } })
  userIds.push(other.id)
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Project decisions' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Reply test' } })
  await prisma.organizationMember.createMany({ data: [owner, other].map(user => ({
    organizationId: org.id, userId: user.id, role: 'member' as const,
  })) })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: owner.id } })
  const actorInput = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: owner.id },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), effectiveUserId: owner.id } })
  const admitted = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma), actorInput)
  if (admitted.decision.status !== 'allowed' || !admitted.actorContext) {
    throw new Error('Email reply fixture must admit its local owner')
  }
  const actor = admitted.actorContext
  const agent = await prisma.agent.create({ data: { name: 'Personal Assistant', organizationId: org.id,
    agentKind: 'personal_assistant', systemManaged: true,
    delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  const home = await ensurePersonalAssistantHome(prisma, { organizationId: org.id,
    agentId: agent.id, teamId: team.id, userId: owner.id })
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: home.channelId } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, agentId: agent.id,
    startedByUserId: owner.id } })
  const mailbox = await prisma.mailboxConnection.create({ data: { organizationId: org.id, ownerUserId: owner.id,
    createdByUserId: owner.id, address: 'business@example.test', label: 'Business', username: 'synthetic',
    imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
    smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', status: 'active',
    credential: { create: { secretCiphertext: sealSecret(EMAIL_REPLY_TEST_KEY, 'synthetic-password',
      AT_REST_SECRET_PURPOSE.mailboxCredential) } } } })
  const correspondent = await prisma.mailboxConnection.create({ data: { organizationId: org.id, ownerUserId: owner.id,
    createdByUserId: owner.id, address: 'allowed@example.test', label: 'Allowed sender', username: 'synthetic',
    imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
    smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', status: 'active' } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { organizationId: org.id, connectionId: mailbox.id,
    agentId: agent.id, grantedByUserId: owner.id } })
  const source = { version: 1, account: { kind: 'mailbox', id: mailbox.id },
    senderAccount: { kind: 'mailbox', id: correspondent.id } }
  const config = { createdByUserId: owner.id,
    launchOrigin: { organizationId: org.id, teamId: team.id, userId: owner.id },
    events: ['comms.email.received'], filter: { connectionId: mailbox.id }, emailSource: source,
    emailReplyBehavior: 'automatic', prompt: 'Reply only if needed. Use our project decisions. Otherwise remain silent.' }
  const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, name: 'Allowed replies',
    type: 'event', config, targetChannelId: channel.id, targetThreadId: thread.id, enabled: true, status: 'active' } })
  /** A fire of the watch; `place` puts it in another thread, the one its delivery was given (`runThreadId`). */
  const createRun = async (overrides: Record<string, unknown> = {},
    place: { threadId?: string; runThreadId?: string } = {}) => {
    const consent = await prisma.emailTriggerReplyConsent.findFirst({ where: { triggerId: trigger.id,
      approvedAt: { not: null }, revokedAt: null }, select: { scopeHash: true } })
    const delivery = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id, source: 'mailbox.events',
      payload: { eventType: 'comms.email.received', source: 'mailbox', connectionId: mailbox.id,
        uidFrom: 10, uidUntil: 12, uidValidity: 7, folder: 'INBOX', ownershipRevision: mailbox.ownershipRevision,
        observedAt: new Date().toISOString(), ...(consent ? { emailReplyScopeHash: consent.scopeHash } : {}),
        ...overrides } as Prisma.InputJsonValue,
      ...(place.runThreadId ? { runThreadId: place.runThreadId } : {}) } })
    const threadId = place.threadId ?? thread.id
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId, triggerId: trigger.id,
      triggerDeliveryId: delivery.id } })
    return { runId: run.id, agentId: agent.id, threadId, organizationId: org.id, interactive: false }
  }
  return { prisma, org, owner, other, project, team, actor, agent, channel, thread, mailbox, correspondent,
    trigger, config, source, createRun, markSuccessful: () => { successful = true } }
}

import type { PrismaClient } from '@prisma/client'
import { ensurePersonalAssistantHome, writeMemberSupervision } from '@nessie/team-admin'

import { seedSupervision } from './member-supervision-fixture.js'

/**
 * The supervision fixture (`seedSupervision`) with the organisation's Personal
 * Assistant and real assistant conversations, made the way the bootstrap makes
 * them (`ensurePersonalAssistantHome`): one per person per team, in that team's
 * channel root (docs/standards/member-supervision.md → "The member's own
 * assistant").
 *
 * - `child` in team one: a conversation the assistant held before the team
 *   marked the child (its binding and a first exchange on 10 November), the
 *   exchange after the mark, a second conversation ("Homework"), a file on a
 *   message from each side of the mark, and a memory from each side;
 * - `child` in team two, where nobody supervises them;
 * - `sibling` and `unsupervised` in team one, with their own.
 *
 * The child is marked in team one at the fixture's `markedAt`, after the first
 * exchange and before everything else.
 */
export type AssistantSupervisionFixture = Awaited<ReturnType<typeof seedAssistantSupervision>>

const day = (date: number, hour: number) => new Date(Date.UTC(2026, 10, date, hour))

export const seedAssistantSupervision = async (prisma: PrismaClient, suffix: string) => {
  const base = await seedSupervision(prisma, suffix)
  const { short, users, organizationId } = base
  const assistant = await prisma.agent.create({ data: {
    organizationId, name: 'Personal Assistant', agentKind: 'personal_assistant', systemManaged: true,
    delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only',
  } })
  // Every assistant conversation here was there from 1 November.
  const homeOf = async (userId: string, teamId: string) => {
    const home = await ensurePersonalAssistantHome(prisma, { agentId: assistant.id, organizationId, teamId, userId })
    await prisma.agentBinding.updateMany({ where: { channelId: home.channelId }, data: { createdAt: day(1, 8) } })
    return home
  }
  const say = (threadId: string, content: string, createdAt: Date, from: 'person' | 'assistant', userId: string) =>
    prisma.message.create({ data: {
      threadId, content, createdAt, role: from === 'assistant' ? 'assistant' : 'user',
      userId: from === 'person' ? userId : null, agentId: from === 'assistant' ? assistant.id : null,
    } })

  // The child's conversation in team one, held since before the mark.
  const home = await homeOf(users.child, base.teamOneId)
  const before = await say(home.threadId, `before-the-mark-${short}`, day(10, 9), 'person', users.child)
  await say(home.threadId, `assistant-before-the-mark-${short}`, day(10, 9), 'assistant', users.child)
  const after = await say(home.threadId, `kolik je 7x8 pls, jsem z toho smutnej ${short}`, day(17, 10), 'person', users.child)
  await say(home.threadId, `Zkusíme to spolu. Kolik je 7x7? ${short}`, day(17, 10), 'assistant', users.child)
  const homework = await prisma.thread.create({ data: { channelId: home.channelId, title: 'Homework' } })
  await say(homework.id, `can u help me rite my storry ${short}`, day(17, 11), 'person', users.child)
  const file = (messageId: string, name: string) => prisma.attachment.create({ data: {
    organizationId, messageId, uploaderId: users.child, kind: 'file', mime: 'text/plain', filename: name,
    sizeBytes: 5n, storageKey: `${name}-${suffix}`,
  } })
  const fileBefore = await file(before.id, 'before.txt')
  const fileAfter = await file(after.id, 'after.txt')
  const thought = (content: string, createdAt: Date, threadId: string | null) => prisma.thought.create({ data: {
    content, contentHash: `${content}-${suffix}`, ownerId: assistant.id, ownerType: 'agent', organizationId,
    teamId: base.teamOneId, channelId: home.channelId, threadId, userId: users.child, createdAt,
  } })
  const memoryBefore = await thought(`remembered-before-the-mark-${short}`, day(10, 10), home.threadId)
  const memoryAfter = await thought(`remembered-after-the-mark-${short}`, day(17, 10), home.threadId)
  const memoryOfHomework = await thought(`remembered-in-homework-${short}`, day(17, 11), homework.id)

  const homeInTeamTwo = await homeOf(users.child, base.teamTwoId)
  await say(homeInTeamTwo.threadId, `team-two-assistant-${short}`, day(17, 12), 'person', users.child)
  const siblingHome = await homeOf(users.sibling, base.teamOneId)
  await say(siblingHome.threadId, `sibling-assistant-${short}`, day(17, 12), 'person', users.sibling)
  const unsupervisedHome = await homeOf(users.unsupervised, base.teamOneId)
  await say(unsupervisedHome.threadId, `unsupervised-assistant-${short}`, day(17, 12), 'person', users.unsupervised)

  const markedAt = day(16, 8)
  await writeMemberSupervision(prisma, {
    organizationId, teamId: base.teamOneId, userId: users.child, supervised: true, ageBand: '8-9',
    updatedByUserId: users.admin, now: markedAt,
  })
  return {
    ...base,
    assistantId: assistant.id,
    assistantMarkedAt: markedAt,
    homes: {
      child: { channelId: home.channelId, threadId: home.threadId, homeworkThreadId: homework.id },
      childInTeamTwo: homeInTeamTwo,
      sibling: siblingHome,
      unsupervised: unsupervisedHome,
    },
    messages: { before: before.id, after: after.id },
    files: { before: fileBefore.id, after: fileAfter.id },
    memories: { before: memoryBefore.id, after: memoryAfter.id, homework: memoryOfHomework.id },
  }
}

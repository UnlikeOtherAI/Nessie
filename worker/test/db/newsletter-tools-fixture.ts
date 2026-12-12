import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import type { NewsletterEmailDocument } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { NEWSLETTER_TOOL_RUNNERS } from '../../src/run/pa-tools/newsletter-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { NewsletterSeed } from './newsletter-follow-up-fixture.js'

// What the newsletter tool tests share: a call as the run makes it, a team's
// Clients to act in, and readbacks of what a call left behind.

export type Actor = { userId: string } | { agentId: string; purpose?: string; deliveryId?: string }

export const call = async (
  context: BuiltinToolRuntimeContext,
  tool: string,
  input: Record<string, unknown> = {},
): Promise<string> => {
  const runner = NEWSLETTER_TOOL_RUNNERS[tool]
  assert.ok(runner, `${tool} is dispatched`)
  if (context.actorContext.actor.actorType === 'user' || context.actorContext.actionContext.effectiveUserId) {
    const prepared = await prepareActorHumanAuthority(context.humanAuthorityAdmission!, context.actorContext)
    if (prepared.actorContext) context.actorContext = prepared.actorContext
  }
  return runner(context, input).then((answer) => answer.outputPreview)
}

export const refusedWith = (expected: string | RegExp) => (error: unknown): boolean => {
  assert.ok(error instanceof Error)
  if (typeof expected === 'string') assert.equal(error.message, expected)
  else assert.match(error.message, expected)
  return true
}

/** One team's Clients, as a person in it: a list, a mailbox, a pictures folder with one picture, a follow-up agent. */
export const seedTeam = async (prisma: PrismaClient, s: NewsletterSeed) => {
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.ownerId } })
  const team = await prisma.team.findUniqueOrThrow({ where: { id: s.teamId }, select: { projectId: true } })
  const listId = await s.list('Regulars')
  const mailbox = await prisma.mailboxConnection.create({ data: {
    address: `news-${randomUUID().slice(0, 8)}@acme.test`, imapHost: 'mail.acme.test', imapPort: 993, label: 'News',
    organizationId: s.organizationId, smtpHost: 'mail.acme.test', smtpPort: 465, smtpSecurity: 'tls', status: 'active',
    teamId: s.teamId, username: 'news',
  } })
  const space = await prisma.knowledgeSpace.create({ data: {
    createdBy: s.ownerId, name: 'Marketing', organizationId: s.organizationId, projectId: team.projectId!,
  } })
  const page = (title: string, kind: 'file' | 'folder', parentPageId: string | null = null) =>
    prisma.knowledgePage.create({ data: {
      createdBy: s.ownerId, kind, organizationId: s.organizationId, parentPageId, projectId: team.projectId!,
      spaceId: space.id, title,
    } })
  const picture = async (title: string, parentPageId: string) => {
    const file = await page(title, 'file', parentPageId)
    const attachment = await prisma.attachment.create({ data: {
      filename: title, kind: 'file', mime: 'image/png', organizationId: s.organizationId, sizeBytes: 10n,
      storageKey: `test/${randomUUID()}`,
    } })
    await prisma.knowledgePageVersion.create({ data: {
      attachmentId: attachment.id, authorId: s.ownerId, authorType: 'user', pageId: file.id, versionNumber: 1,
    } })
    return file.id
  }
  const folder = await page('Newsletter pictures', 'folder')
  const elsewhere = await page('Drafts', 'folder')
  const beans = await picture('Beans.png', folder.id)
  // A picture of the same team, outside the folder the team named: never one an email may show.
  const outside = await picture('Private.png', elsewhere.id)
  await prisma.team.update({
    where: { id: s.teamId },
    data: {
      newsletterSettings: {
        picturesSpaceId: space.id, picturesFolderPageId: folder.id, postalAddress: '',
        challengeProvider: null, challengeSiteKey: null, challengeSecretRef: null, brand: {},
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      },
    },
  })
  // An agent a person may choose: a team agent they can see working, in one of the team's public rooms.
  const agentId = await s.agent('Scout')
  const room = await prisma.channel.create({ data: {
    label: 'cafe', organizationId: s.organizationId, projectId: team.projectId!, slug: `cafe-${randomUUID().slice(0, 8)}`,
    teamId: s.teamId, visibility: 'public',
  } })
  await prisma.agentBinding.create({ data: { agentId, channelId: room.id } })
  return { agentId, beans, listId, mailboxId: mailbox.id, outside, roomId: room.id }
}

export const toolContext = (
  prisma: PrismaClient,
  s: NewsletterSeed,
  actor: Actor,
  teamId: string = s.teamId,
): BuiltinToolRuntimeContext => ({
  humanAuthorityAdmission: createUoaHumanAdmission(prisma),
  actorContext: 'userId' in actor
    ? {
        actor: { actorId: actor.userId, actorType: 'user', roles: ['member'] },
        actionContext: { requestId: `req-${randomUUID()}` },
        tenant: { organizationId: s.organizationId, teamId },
      }
    : {
        actor: { actorId: actor.agentId, actorType: 'agent', roles: ['system'] },
        actionContext: {
          requestId: `req-${randomUUID()}`,
          ...(actor.purpose ? { purpose: actor.purpose } : {}),
          ...(actor.deliveryId ? { internalEventDeliveryId: actor.deliveryId } : {}),
        },
        tenant: { organizationId: s.organizationId },
      },
  agentId: 'agentId' in actor ? actor.agentId : randomUUID(),
  agentKind: 'personal_assistant',
  channel: { id: randomUUID(), organizationId: s.organizationId, owningTeamId: teamId },
  consumedSources: createConsumedSourceSink(),
  prisma,
  run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
  runContext: {},
  toolCallId: `call_${randomUUID()}`,
} as unknown as BuiltinToolRuntimeContext)

export const idOf = (answer: string): string => /campaignId=([0-9a-f-]{36})/.exec(answer)?.[1] ?? assert.fail(answer)
export const revisionOf = (answer: string): number =>
  Number(/contentRevision=(\d+)/.exec(answer)?.[1] ?? assert.fail(answer))

export const contentOf = async (prisma: PrismaClient, campaignId: string) => {
  const row = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  return { document: row.content as unknown as NewsletterEmailDocument, revision: row.contentRevision, row }
}

export const auditActions = async (prisma: PrismaClient, organizationId: string, resourceId: string) =>
  (await prisma.auditLog.findMany({ where: { organizationId, resourceId }, orderBy: { createdAt: 'asc' } }))
    .map((entry) => ({ action: entry.action, actorId: entry.actorId, teamId: entry.teamId }))

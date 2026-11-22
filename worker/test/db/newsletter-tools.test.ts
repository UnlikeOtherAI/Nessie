import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS, NEWSLETTER_FOLLOW_UP_TOOL_IDS, NEWSLETTER_TOOL_IDS,
  createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import {
  NEWSLETTER_ACTIVITY_BOUNDS,
  NEWSLETTER_ACTIVITY_INTERNAL_EVENT,
  NEWSLETTER_SEND_TOPIC,
  type NewsletterEmailDocument,
} from '@nessie/schemas'

import { tellNewsletterFollowUp } from '../../src/control/newsletter/follow-up.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { blocksPrivateConversationWrite } from '../../src/run/execute/private-conversation-write-gate.js'
import { resolveWithheldRunToolIds } from '../../src/run/execute/run-tool-admission.js'
import {
  NEWSLETTER_NEEDS_A_PERSON,
  NEWSLETTER_NOT_IN_TEAM,
  NEWSLETTER_RESTRICTED_SOURCES,
  newsletterRunAccess,
} from '../../src/run/pa-tools/newsletter-access.js'
import { NEWSLETTER_TOOL_RUNNERS } from '../../src/run/pa-tools/newsletter-tools.js'
import { builtinCatalogOperations } from '../../src/run/tool-catalog-adapter.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runJobOf } from './internal-event-fixture.js'
import { job, seedNewsletter, type NewsletterSeed } from './newsletter-follow-up-fixture.js'
import { assertGlobalQueuesQuiet } from './support.js'

// The newsletter tools (docs/standards/newsletter.md → "Agents"): an agent
// prepares a campaign as the person it acts for, in the run's team, through
// the functions the routes call; a follow-up wake reads its own campaign; and
// nothing sends.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Actor = { userId: string } | { agentId: string; purpose?: string; deliveryId?: string }

const call = async (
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

const refusedWith = (expected: string | RegExp) => (error: unknown): boolean => {
  assert.ok(error instanceof Error)
  if (typeof expected === 'string') assert.equal(error.message, expected)
  else assert.match(error.message, expected)
  return true
}

/** One team's Clients, as a person in it: a list, a mailbox, a pictures folder with one picture, a follow-up agent. */
const seedTeam = async (prisma: PrismaClient, s: NewsletterSeed) => {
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
  await prisma.newsletterSettings.create({ data: {
    organizationId: s.organizationId, picturesFolderPageId: folder.id, picturesSpaceId: space.id, teamId: s.teamId,
  } })
  // An agent a person may choose: a team agent they can see working, in one of the team's public rooms.
  const agentId = await s.agent('Scout')
  const room = await prisma.channel.create({ data: {
    label: 'cafe', organizationId: s.organizationId, projectId: team.projectId!, slug: `cafe-${randomUUID().slice(0, 8)}`,
    teamId: s.teamId, visibility: 'public',
  } })
  await prisma.agentBinding.create({ data: { agentId, channelId: room.id } })
  return { agentId, beans, listId, mailboxId: mailbox.id, outside, roomId: room.id }
}

/** Arguments each tool would take, so a refusal is about who asks, never about what was asked. */
const argumentsFor = (campaignId: string): Record<string, Record<string, unknown>> => ({
  newsletter_campaign_list: {},
  newsletter_campaign_read: { campaignId },
  newsletter_campaign_create: { name: 'Another' },
  newsletter_campaign_update: { campaignId, name: 'Renamed' },
  newsletter_content_set: { campaignId, baseRevision: 0, blocks: [] },
  newsletter_report_read: { campaignId },
  newsletter_recipients_read: { campaignId },
  newsletter_template_list: {},
  newsletter_template_save: { campaignId, name: 'Kept' },
})

const toolContext = (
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

const idOf = (answer: string): string => /campaignId=([0-9a-f-]{36})/.exec(answer)?.[1] ?? assert.fail(answer)
const revisionOf = (answer: string): number =>
  Number(/contentRevision=(\d+)/.exec(answer)?.[1] ?? assert.fail(answer))

const contentOf = async (prisma: PrismaClient, campaignId: string) => {
  const row = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  return { document: row.content as unknown as NewsletterEmailDocument, revision: row.contentRevision, row }
}

const auditActions = async (prisma: PrismaClient, organizationId: string, resourceId: string) =>
  (await prisma.auditLog.findMany({ where: { organizationId, resourceId }, orderBy: { createdAt: 'asc' } }))
    .map((entry) => ({ action: entry.action, actorId: entry.actorId, teamId: entry.teamId }))

runDatabaseTest('a person\'s agent prepares a draft: start it, address it, write its email, keep it as a template', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const context = toolContext(prisma, s, { userId: s.ownerId })

  const listed = await call(context, 'newsletter_campaign_list')
  assert.match(listed, /## Campaigns\nNone\./)
  assert.ok(listed.includes(`"Regulars" (listId=${team.listId})`), listed)
  assert.ok(listed.includes(`(senderConnectionId=${team.mailboxId})`), listed)
  assert.ok(listed.includes(`(agentId=${team.agentId})`), listed)
  assert.deepEqual(context.consumedSources?.list(), [{ scopeType: 'team', scopeId: s.teamId }],
    'the team\'s newsletters entered the run')

  const created = await call(context, 'newsletter_campaign_create', { name: 'Říjnové novinky', listId: team.listId })
  const campaignId = idOf(created)
  assert.match(created, /contentRevision=0/)
  assert.ok(created.includes(`(/comms/newsletter/campaigns/${campaignId})`), 'a link the person opens')
  assert.match(created, /It still needs a mailbox to send from and a from name, a subject, an email\./)

  const updated = await call(context, 'newsletter_campaign_update', {
    campaignId, subject: 'New beans 🫘', previewText: 'and a table for two', fromName: 'Acme Coffee',
    senderConnectionId: team.mailboxId, agentId: team.agentId,
  })
  assert.match(updated, /It still needs an email\./)
  assert.ok(await prisma.agentTrigger.findFirst({ where: { agentId: team.agentId, eventName: 'newsletter.activity' } }),
    'choosing the follow-up agent installs its trigger, as the route\'s choice does')

  const read = await call(context, 'newsletter_campaign_read', { campaignId })
  assert.equal(revisionOf(read), 0)
  assert.ok(read.includes(`- ${team.beans}: "Beans.png"`), 'the folder\'s picture is offered')
  assert.equal(read.includes(team.outside), false, 'a picture outside the folder is not')

  const blocks = [
    { type: 'Section', background: '#1f2937', blocks: [
      { type: 'Heading', text: 'New beans' },
      { type: 'Text', text: '**Fresh** from Huila. See [the menu](https://acme.test/menu).\n\n<script>alert(1)</script>' },
    ] },
    { type: 'Columns', layout: 'thirds',
      left: [{ type: 'Picture', pictureId: team.beans, alt: 'Beans' }],
      middle: [{ type: 'Text', text: '- Huila\n- Sidamo' }],
      right: [{ type: 'Button', label: 'Book a table', url: 'https://acme.test/book' }] },
  ]
  const written = await call(context, 'newsletter_content_set', { campaignId, baseRevision: 0, blocks })
  assert.equal(revisionOf(written), 1)
  assert.match(written, /Its blocks: .*\(Section: .*\(Heading\).*\(Text\)\).*\(Columns: left .*; middle .*; right .*\)/)
  assert.match(written, /Nothing is missing: a person can open it, see who it goes to and send it\./)
  const stored = await contentOf(prisma, campaignId)
  assert.equal(stored.revision, 1)
  const [section, columns] = stored.document.content
  assert.equal(section?.type, 'Section')
  assert.equal(columns?.type, 'Columns')
  if (section?.type !== 'Section' || columns?.type !== 'Columns') return
  const text = section.props.blocks[1]
  assert.equal(text?.type, 'Text')
  const html = text?.type === 'Text' ? text.props.html : ''
  assert.match(html, /<strong>Fresh<\/strong>/)
  assert.match(html, /<a href="https:\/\/acme\.test\/menu">the menu<\/a>/)
  assert.equal(/<script/i.test(html), false, 'what a model wrote is reduced like any write')
  assert.equal(columns.props.layout, 'thirds')
  assert.deepEqual(columns.props.middle.map((block) => block.type), ['Text'])
  assert.equal(columns.props.left[0]?.type === 'Picture' ? columns.props.left[0].props.pictureId : null, team.beans)

  // Written over a revision that has moved: nothing changes, and the model is told what to do.
  await assert.rejects(call(context, 'newsletter_content_set', { campaignId, baseRevision: 0, blocks: [] }),
    refusedWith(new RegExp('^Not written: the email changed since revision 0 — it is at 1 now\\. '
      + 'Read it again with newsletter_campaign_read')))
  // A picture that is not one of the team's newsletter pictures, and a band inside a band.
  await assert.rejects(call(context, 'newsletter_content_set', { campaignId, baseRevision: 1, blocks: [
    { type: 'Picture', pictureId: team.outside },
  ] }), refusedWith(/^Not written: .*is not one of the pictures listed/))
  await assert.rejects(call(context, 'newsletter_content_set', { campaignId, baseRevision: 1, blocks: [
    { type: 'Section', blocks: [{ type: 'Section', blocks: [] }] },
  ] }), refusedWith(/^Not written: /))
  assert.equal((await contentOf(prisma, campaignId)).revision, 1, 'no refused write reached the email')

  // An element's picture is one of the team's newsletter pictures too, at any depth: a hero in a card, a
  // gallery's, a grid's items. A stock picture is Nessie's own and is not asked of the folder.
  const elements = idOf(await call(context, 'newsletter_campaign_create', { name: 'Elements', listId: team.listId }))
  const withElements = await call(context, 'newsletter_content_set', { campaignId: elements, baseRevision: 0, blocks: [
    { type: 'Card', background: '#f3ead8', blocks: [{ type: 'Hero', pictureId: team.beans, heading: 'New beans', alt: 'Beans' }] },
    { type: 'Gallery', pictures: [{ pictureId: team.beans, alt: 'Beans' }, { stockId: 'food/item-2', alt: 'A cup' }] },
    { type: 'Products', items: [{ pictureId: team.beans, name: 'Huila', price: '12' }] },
  ] })
  assert.equal(revisionOf(withElements), 1)
  const [card, gallery, grid] = (await contentOf(prisma, elements)).document.content
  assert.ok(card?.type === 'Card' && card.props.blocks[0]?.type === 'Hero' && card.props.blocks[0].props.pictureId === team.beans)
  assert.ok(gallery?.type === 'Gallery')
  assert.deepEqual(gallery.props.pictures.map((picture) => picture.pictureId ?? picture.stockId), [team.beans, null])
  assert.equal(gallery.props.pictures[1]?.stockId, 'food/item-2')
  assert.ok(grid?.type === 'Products' && grid.props.items[0]?.pictureId === team.beans)
  for (const blocks of [
    [{ type: 'Hero', pictureId: team.outside }],
    [{ type: 'Card', blocks: [{ type: 'Gallery', pictures: [{ pictureId: team.outside }] }] }],
    [{ type: 'Products', items: [{ pictureId: team.outside, name: 'Elsewhere' }] }],
  ]) {
    await assert.rejects(call(context, 'newsletter_content_set', { campaignId: elements, baseRevision: 1, blocks }),
      refusedWith(/^Not written: .*is not one of the pictures listed/))
  }

  const saved = await call(context, 'newsletter_template_save', { campaignId, name: 'House style' })
  const templateId = /templateId=([0-9a-f-]{36})/.exec(saved)?.[1] ?? assert.fail(saved)
  assert.match(await call(context, 'newsletter_template_list'), new RegExp(`"House style" \\(templateId=${templateId}\\)`))
  const fromTemplate = idOf(await call(context, 'newsletter_campaign_create', { name: 'November', templateId }))
  assert.deepEqual((await contentOf(prisma, fromTemplate)).document, stored.document)

  assert.deepEqual(await auditActions(prisma, s.organizationId, campaignId), [
    { action: 'comms.newsletter.campaign_created', actorId: s.ownerId, teamId: s.teamId },
    { action: 'comms.newsletter.campaign_updated', actorId: s.ownerId, teamId: s.teamId },
  ], 'the routes\' own entries, as the person')
  assert.deepEqual(await auditActions(prisma, s.organizationId, templateId), [
    { action: 'comms.newsletter.template_saved', actorId: s.ownerId, teamId: s.teamId },
  ])

  // Nothing went anywhere: no audience, no recipient, no send job.
  const { row } = await contentOf(prisma, campaignId)
  assert.deepEqual([row.status, row.audienceState, row.recipientCount], ['draft', 'none', 0])
  assert.equal(await prisma.newsletterRecipient.count({ where: { campaignId } }), 0)
  assert.equal(await prisma.queueJob.count({
    where: { topic: NEWSLETTER_SEND_TOPIC, payload: { path: ['campaignId'], equals: campaignId } },
  }), 0)
})

runDatabaseTest('the team is the boundary, and the person\'s own rights are the agent\'s', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const context = toolContext(prisma, s, { userId: s.ownerId })
  const otherTeamId = await s.team('Other team')
  const theirs = await prisma.newsletterCampaign.create({ data: {
    content: { content: [], root: { props: {} } }, name: 'Theirs', organizationId: s.organizationId, teamId: otherTeamId,
  } })
  const theirList = await prisma.commsContactList.create({
    data: { name: 'Their list', organizationId: s.organizationId, teamId: otherTeamId },
  })
  const theirAgent = await s.agent('Their agent', otherTeamId)
  const theirMailbox = await prisma.mailboxConnection.create({ data: {
    address: 'theirs@acme.test', imapHost: 'mail.acme.test', imapPort: 993, label: 'Theirs',
    organizationId: s.organizationId, smtpHost: 'mail.acme.test', smtpPort: 465, smtpSecurity: 'tls', status: 'active',
    teamId: otherTeamId, username: 'theirs',
  } })

  // Another team's campaign answers as a missing one, to an organisation owner too.
  const notFound = refusedWith('There is no such campaign in this team. newsletter_campaign_list lists them.')
  await assert.rejects(call(context, 'newsletter_campaign_read', { campaignId: theirs.id }), notFound)
  await assert.rejects(call(context, 'newsletter_report_read', { campaignId: theirs.id }), notFound)
  await assert.rejects(call(context, 'newsletter_recipients_read', { campaignId: theirs.id }), notFound)
  await assert.rejects(call(context, 'newsletter_campaign_update', { campaignId: theirs.id, name: 'Mine now' }), notFound)
  await assert.rejects(call(context, 'newsletter_content_set', { campaignId: theirs.id, baseRevision: 0, blocks: [] }),
    notFound)
  await assert.rejects(call(context, 'newsletter_template_save', { campaignId: theirs.id, name: 'Copied' }), notFound)
  await assert.rejects(call(context, 'newsletter_campaign_create', { name: 'Copy', fromCampaignId: theirs.id }), notFound)
  assert.equal(await call(context, 'newsletter_campaign_list').then((answer) => answer.includes('Theirs')), false)

  // What a campaign is addressed with is held to the person's own rights.
  const mine = idOf(await call(context, 'newsletter_campaign_create', { name: 'Mine' }))
  await assert.rejects(call(context, 'newsletter_campaign_update', { campaignId: mine, listId: theirList.id }),
    refusedWith(/^There is no such contact list in this team\./))
  await assert.rejects(call(context, 'newsletter_campaign_update', { campaignId: mine, senderConnectionId: theirMailbox.id }),
    refusedWith(/^The person you act for may not send from that mailbox\./))
  await assert.rejects(call(context, 'newsletter_campaign_update', { campaignId: mine, agentId: theirAgent }),
    refusedWith(/^That agent cannot follow up on this team's newsletters/))
  await assert.rejects(call(context, 'newsletter_campaign_create', { name: 'Theirs', listId: theirList.id }),
    refusedWith(/^There is no such contact list in this team\./))

  // A run that read what not everyone in the team may read writes none of it into the team's newsletter.
  const restricted = toolContext(prisma, s, { userId: s.ownerId })
  restricted.consumedSources?.add({ scopeType: 'project', scopeId: randomUUID() })
  for (const [tool, input] of [
    ['newsletter_campaign_create', { name: 'From a project' }],
    ['newsletter_campaign_update', { campaignId: mine, subject: 'From a project' }],
    ['newsletter_content_set', { campaignId: mine, baseRevision: 0, blocks: [{ type: 'Heading', text: 'Secret' }] }],
    ['newsletter_template_save', { campaignId: mine, name: 'From a project' }],
  ] as const) {
    await assert.rejects(call(restricted, tool, input), refusedWith(NEWSLETTER_RESTRICTED_SOURCES), tool)
  }
  assert.equal((await contentOf(prisma, mine)).revision, 0)
  // What the team and the organisation may read is the team's newsletter's to carry.
  const teamOnly = toolContext(prisma, s, { userId: s.ownerId })
  teamOnly.consumedSources?.add({ scopeType: 'team', scopeId: s.teamId })
  teamOnly.consumedSources?.add({ scopeType: 'organization', scopeId: s.organizationId })
  assert.match(await call(teamOnly, 'newsletter_content_set', { campaignId: mine, baseRevision: 0, blocks: [] }),
    /^Written: contentRevision=1\./)

  // In a team they are not a member of, the person has no newsletters at all; nor does a run with nobody behind it.
  const elsewhere = toolContext(prisma, s, { userId: s.ownerId }, otherTeamId)
  for (const tool of NEWSLETTER_TOOL_IDS) {
    await assert.rejects(call(elsewhere, tool, argumentsFor(theirs.id)[tool]),
      refusedWith(NEWSLETTER_NOT_IN_TEAM), tool)
  }
  assert.deepEqual(elsewhere.consumedSources?.list(), [], 'nothing of a team the person is not in entered the run')
  const nobody = toolContext(prisma, s, { agentId: team.agentId })
  assert.equal(newsletterRunAccess(nobody.actorContext), 'none')
  for (const tool of NEWSLETTER_TOOL_IDS) {
    await assert.rejects(call(nobody, tool, argumentsFor(mine)[tool]), refusedWith(NEWSLETTER_NEEDS_A_PERSON), tool)
  }
  // A person whose membership was deactivated is refused as the API refuses them.
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: s.organizationId, userId: s.ownerId } },
    data: { deactivatedAt: new Date() },
  })
  await assert.rejects(call(context, 'newsletter_campaign_list'), refusedWith(/^Your access to this organisation is not active/))
})

runDatabaseTest('a sent campaign keeps its email and its draft-only fields; its name and agent still change', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const context = toolContext(prisma, s, { userId: s.ownerId })
  const campaignId = await s.campaign({ listId: team.listId })
  const before = await contentOf(prisma, campaignId)

  const notDraft = refusedWith(/^This campaign is no longer a draft: only its name and follow-up agent change now\./)
  await assert.rejects(call(context, 'newsletter_content_set', {
    campaignId, baseRevision: before.revision, blocks: [{ type: 'Heading', text: 'Changed' }],
  }), notDraft)
  for (const patch of [{ subject: 'Changed' }, { previewText: 'Changed' }, { fromName: 'Changed' },
    { listId: null }, { senderConnectionId: team.mailboxId }]) {
    await assert.rejects(call(context, 'newsletter_campaign_update', { campaignId, ...patch }), notDraft)
  }
  const renamed = await call(context, 'newsletter_campaign_update', { campaignId, name: 'October, as sent', agentId: team.agentId })
  assert.match(renamed, /^Changed\. \[October, as sent\]/)
  const after = await contentOf(prisma, campaignId)
  assert.deepEqual([after.revision, after.document, after.row.subject],
    [before.revision, before.document, before.row.subject])
  assert.equal(after.row.status, 'sent')
})

runDatabaseTest('a follow-up wake reads its own campaign\'s report and every recipient past the payload, and nothing else', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const campaignId = await s.campaign({ listId: team.listId, agentId: team.agentId })
  const otherCampaign = await s.campaign({ name: 'September' })
  const clickers = NEWSLETTER_ACTIVITY_BOUNDS.clicked + 5
  for (let index = 0; index < clickers; index += 1) {
    await s.recipient(campaignId, `Klára ${String(index).padStart(2, '0')}`, { openedAt: 2, clicked: { at: 3, links: [0] } })
  }
  await s.recipient(campaignId, 'Nobody Yet')
  await s.choose(team.agentId)

  const outcome = await tellNewsletterFollowUp(prisma, job(campaignId))
  assert.equal(outcome.kind, 'told')
  const threadId = outcome.kind === 'told' ? outcome.fired.deliveries[0]?.threadId : null
  const run = await prisma.run.findFirstOrThrow({ where: { threadId: threadId ?? '' }, orderBy: { createdAt: 'desc' } })
  const { actorContext } = await runJobOf(prisma, run.id)
  assert.equal(newsletterRunAccess(actorContext as never), 'follow_up')
  const wake = {
    ...toolContext(prisma, s, { agentId: team.agentId }),
    actorContext,
  } as unknown as BuiltinToolRuntimeContext

  // The recipients past the payload's bounds, a page at a time, by the fact they clicked.
  const named: string[] = []
  let cursor: string | undefined
  for (let page = 0; page < 5; page += 1) {
    const answer = await call(wake, 'newsletter_recipients_read', { filter: 'clicked', limit: 10, ...(cursor ? { cursor } : {}) })
    assert.match(answer, new RegExp(`^${clickers} match;`))
    named.push(...[...answer.matchAll(/^- "(Klára \d+)"/gm)].map((match) => match[1]!))
    cursor = /pass cursor=(\S+)\.$/m.exec(answer)?.[1]
    if (!cursor) break
  }
  assert.equal(named.length, clickers)
  assert.equal(new Set(named).size, clickers)
  assert.deepEqual(wake.consumedSources?.list(), [{ scopeType: 'team', scopeId: s.teamId }])

  assert.ok((await call(wake, 'newsletter_report_read'))
    .includes(`"See the menu" https://acme.example/menu — ${clickers} clicks by ${clickers} people`))
  assert.match(await call(wake, 'newsletter_campaign_read', { campaignId }), /contentRevision=0/)
  await assert.rejects(call(wake, 'newsletter_recipients_read', { campaignId: otherCampaign }),
    refusedWith(`A follow-up wake reads only its own campaign (campaignId=${campaignId}).`))
  const unavailable = NEWSLETTER_TOOL_IDS.filter(id =>
    !(NEWSLETTER_FOLLOW_UP_TOOL_IDS as readonly string[]).includes(id))
  for (const tool of unavailable) {
    await assert.rejects(call(wake, tool, argumentsFor(campaignId)[tool]), refusedWith(NEWSLETTER_NEEDS_A_PERSON), tool)
  }

  // Another agent put in charge of the campaign: the old wake reaches nothing.
  const successor = await s.agent('Successor')
  await prisma.newsletterCampaign.update({ where: { id: campaignId }, data: { agentId: successor } })
  await assert.rejects(call(wake, 'newsletter_recipients_read'), refusedWith(NEWSLETTER_NEEDS_A_PERSON))
  // And another agent's wake, with this delivery, never reached it at all.
  const impostor = { ...wake, agentId: successor } as BuiltinToolRuntimeContext
  await prisma.newsletterCampaign.update({ where: { id: campaignId }, data: { agentId: team.agentId } })
  await assert.rejects(call(impostor, 'newsletter_recipients_read'), refusedWith(NEWSLETTER_NEEDS_A_PERSON))
})

test('a shared agent that read a private conversation writes nothing into a newsletter; it may still read', () => {
  const gate = (toolName: string, agentKind: string) => {
    const sink = createConsumedSourceSink()
    sink.addPrivateConversationSource({ sourceAuthorUserId: 'person', sourceChannelId: 'private-room' })
    return blocksPrivateConversationWrite({
      context: { agent: { agentKind }, consumedSources: sink } as never, isExternal: false, toolName,
    })
  }
  for (const tool of ['newsletter_campaign_create', 'newsletter_campaign_update', 'newsletter_content_set',
    'newsletter_template_save']) {
    assert.equal(gate(tool, 'shared'), true, tool)
    // The Personal Assistant writes as its person, in that person's own conversation.
    assert.equal(gate(tool, 'personal_assistant'), false, tool)
  }
  for (const tool of ['newsletter_campaign_list', 'newsletter_campaign_read', 'newsletter_report_read',
    'newsletter_recipients_read', 'newsletter_template_list']) assert.equal(gate(tool, 'shared'), false, tool)
})

test('who is offered the tools: a person all nine, a follow-up wake its reads, a customer\'s wake none', () => {
  const base = { clientsChannels: true, isHandoffTurn: false, todosEnabled: false }
  const offered = (withheld: ReadonlySet<string>) => NEWSLETTER_TOOL_IDS.filter((id) => !withheld.has(id)).sort()
  assert.deepEqual(offered(resolveWithheldRunToolIds({ ...base, newsletterAccess: 'person' })), [...NEWSLETTER_TOOL_IDS].sort())
  assert.deepEqual(offered(resolveWithheldRunToolIds({
    ...base, internalEvent: NEWSLETTER_ACTIVITY_INTERNAL_EVENT, newsletterAccess: 'follow_up',
  })), [...NEWSLETTER_FOLLOW_UP_TOOL_IDS].sort(), 'a trusted wake holds its policy\'s tools, these among them')
  assert.deepEqual(offered(resolveWithheldRunToolIds({ ...base, newsletterAccess: 'none' })), [])
  // A stranger's message wakes a run that holds every Clients tool: the newsletter is not one of them.
  assert.deepEqual(offered(resolveWithheldRunToolIds({ ...base, clientsReply: true, newsletterAccess: 'person' })), [])
  assert.deepEqual(Object.keys(NEWSLETTER_TOOL_RUNNERS).sort(), [...NEWSLETTER_TOOL_IDS].sort(),
    'nothing is dispatched that sends, schedules, tests, resends or deletes')
  // Found through `tool_catalog` like every builtin: one capability, its brief and its guide.
  const operations = builtinCatalogOperations(BUILTIN_TOOL_DEFINITIONS)
    .filter((operation) => operation.capabilityId === 'newsletter')
  assert.deepEqual(operations.map((operation) => operation.descriptor.toolName).sort(), [...NEWSLETTER_TOOL_IDS].sort())
  assert.ok(operations.every((operation) => operation.capabilityLabel === 'Newsletter' && operation.capabilityBrief))
})

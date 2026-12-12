import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { loadNewsletterDesign } from '@nessie/newsletter-designs'
import { newsletterBlocks, type NewsletterEmailDocument } from '@nessie/schemas'

import { seedNewsletter, type NewsletterSeed } from './newsletter-follow-up-fixture.js'
import {
  auditActions, call, contentOf, idOf, refusedWith, revisionOf, seedTeam, toolContext,
} from './newsletter-tools-fixture.js'

// What the newsletter's agent doors gained beside the person's buttons
// (docs/standards/newsletter-agent-parity.md): the pictures as the picker lists
// them for the person, Write the email on a draft that exists, one change at a
// time as the designer makes it, Duplicate and Resend, the home's order and
// search, a duplicate template name, and a design's words in the person's own
// language.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/** A picture file in a folder, its one version carrying the basis given, added at the moment given. */
const picture = async (
  prisma: PrismaClient,
  s: NewsletterSeed,
  at: { folderId: string; spaceId: string; projectId: string },
  title: string,
  createdAt: Date,
  basis: { scopeType: string; scopeId: string } | null = null,
) => {
  const page = await prisma.knowledgePage.create({ data: {
    createdAt, createdBy: s.ownerId, kind: 'file', organizationId: s.organizationId, parentPageId: at.folderId,
    projectId: at.projectId, spaceId: at.spaceId, title,
  } })
  const attachment = await prisma.attachment.create({ data: {
    filename: title, kind: 'file', mime: 'image/png', organizationId: s.organizationId, sizeBytes: 10n,
    storageKey: `test/${randomUUID()}`,
  } })
  await prisma.knowledgePageVersion.create({ data: {
    attachmentId: attachment.id, authorId: s.ownerId, authorType: 'user', pageId: page.id, versionNumber: 1,
    ...(basis ? { basisScopes: { create: { organizationId: s.organizationId, ...basis } } } : {}),
  } })
  return page.id
}

runDatabaseTest('the pictures are the picker\'s for the person: all of them, newest first, none they may not read', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const context = toolContext(prisma, s, { userId: s.ownerId })
  const teamRow = await prisma.team.findUniqueOrThrow({ where: { id: s.teamId }, select: { newsletterSettings: true } })
  const settings = (teamRow.newsletterSettings ?? {}) as { picturesFolderPageId?: string }
  const folder = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: settings.picturesFolderPageId! } })
  const at = { folderId: folder.id, projectId: folder.projectId!, spaceId: folder.spaceId }
  const newest = await picture(prisma, s, at, 'Autumn.png', new Date(Date.now() + 60_000))
  const someoneElse = await prisma.user.create({ data: { email: `nl-other-${randomUUID()}@example.test` } })
  t.after(() => prisma.user.deleteMany({ where: { id: someoneElse.id } }))
  // Made from what only somebody else may read: its very name is theirs.
  const theirs = await picture(prisma, s, at, 'Their private picture.png', new Date(Date.now() + 120_000),
    { scopeType: 'user', scopeId: someoneElse.id })

  const read = await call(context, 'newsletter_brand_read')
  const listed = read.slice(read.indexOf('## Pictures to choose from'))
  assert.ok(listed.indexOf(`- ${newest}: "Autumn.png"`) > 0, read)
  assert.ok(listed.indexOf(`- ${newest}:`) < listed.indexOf(`- ${team.beans}:`), 'newest first, as the picker')
  assert.equal(read.includes('Their private picture'), false, 'a picture the person may not read is not listed')
  assert.equal(read.includes(theirs), false)
  assert.equal(read.includes(team.outside), false, 'a picture outside the folder is not one')

  const campaignId = idOf(await call(context, 'newsletter_campaign_create', { name: 'Pictures' }))
  const campaign = await call(context, 'newsletter_campaign_read', { campaignId })
  assert.ok(campaign.includes(`- ${newest}: "Autumn.png"`) && !campaign.includes(theirs), campaign)
  // What was listed is the folder's, released to the team's newsletters: the run may still write one.
  assert.match(await call(context, 'newsletter_content_set', { campaignId, baseRevision: 0,
    blocks: [{ type: 'Picture', pictureId: newest, alt: 'Autumn' }] }), /^Written: contentRevision=1\./)

  // A folder in a space the person cannot open lists nothing, not even its names.
  await prisma.knowledgeSpace.update({ where: { id: at.spaceId }, data: { createdBy: someoneElse.id, visibility: 'private' } })
  const closed = await call(toolContext(prisma, s, { userId: s.ownerId }), 'newsletter_brand_read')
  assert.match(closed, /None you may read/)
  assert.equal(closed.includes('Beans.png') || closed.includes('Autumn.png'), false, closed)
})

runDatabaseTest('a draft\'s email starts again from a template or a campaign, and changes a block at a time', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const context = toolContext(prisma, s, { userId: s.ownerId })

  const source = idOf(await call(context, 'newsletter_campaign_create', { name: 'Source', listId: team.listId }))
  await call(context, 'newsletter_content_set', { campaignId: source, baseRevision: 0, blocks: [
    { type: 'Heading', text: 'From the source' }, { type: 'Text', text: 'Its **own** words.' },
  ] })
  const saved = await call(context, 'newsletter_template_save', { campaignId: source, name: 'House style' })
  const templateId = /templateId=([0-9a-f-]{36})/.exec(saved)?.[1] ?? assert.fail(saved)
  // A name the team already uses, whatever its case or spacing, is refused by the shared save.
  await assert.rejects(call(context, 'newsletter_template_save', { campaignId: source, name: '  house STYLE ' }),
    refusedWith(/^Not saved: the team already has a template of that name/))
  assert.equal(await prisma.newsletterTemplate.count({ where: { teamId: s.teamId } }), 1)

  const draft = idOf(await call(context, 'newsletter_campaign_create', { name: 'Draft' }))
  await call(context, 'newsletter_campaign_update', { campaignId: draft, subject: 'Kept subject' })
  const fromTemplate = await call(context, 'newsletter_content_start', { campaignId: draft, baseRevision: 0, templateId })
  assert.equal(revisionOf(fromTemplate), 1)
  const template = await prisma.newsletterTemplate.findUniqueOrThrow({ where: { id: templateId } })
  assert.deepEqual((await contentOf(prisma, draft)).document, template.content)
  assert.equal((await contentOf(prisma, draft)).row.subject, 'Kept subject', 'the subject stays')
  await assert.rejects(call(context, 'newsletter_content_start', { campaignId: draft, baseRevision: 0, fromCampaignId: source }),
    refusedWith(/^Not written: the email changed since revision 0 — it is at 1 now\./))
  await call(context, 'newsletter_content_start', { campaignId: draft, baseRevision: 1, fromCampaignId: source })
  assert.deepEqual((await contentOf(prisma, draft)).document, (await contentOf(prisma, source)).document)
  await assert.rejects(call(context, 'newsletter_content_start', { campaignId: draft, baseRevision: 2 }),
    refusedWith('Name one starting point: templateId or fromCampaignId.'))

  // One change at a time, as the designer makes them, in order; the subject is the campaign's own field.
  const [heading] = newsletterBlocks((await contentOf(prisma, draft)).document)
  assert.ok(heading)
  const edited = await call(context, 'newsletter_content_edit', { campaignId: draft, baseRevision: 2, calls: [
    { name: 'email_update_block', arguments: { id: heading.props.id, text: 'Changed heading' } },
    { name: 'email_insert_block', arguments: { block: { type: 'Button', label: 'Book' }, after: heading.props.id } },
    { name: 'email_set_style', arguments: { accentColor: '#0f5c45' } },
    { name: 'email_set_subject', arguments: { subject: 'A new subject' } },
  ] })
  assert.equal(revisionOf(edited), 3)
  const after = await contentOf(prisma, draft)
  const blocks = newsletterBlocks(after.document as NewsletterEmailDocument)
  assert.deepEqual(blocks.map((block) => block.type), ['Heading', 'Button', 'Text'])
  assert.equal(blocks[0]?.type === 'Heading' ? blocks[0].props.text : null, 'Changed heading')
  assert.equal(after.document.root.props.accentColor, '#0f5c45')
  assert.equal(after.row.subject, 'A new subject')
  // A refused call writes nothing, and says which call it was and why.
  await assert.rejects(call(context, 'newsletter_content_edit', { campaignId: draft, baseRevision: 3, calls: [
    { name: 'email_set_style', arguments: { accentColor: '#112233' } },
    { name: 'email_remove_block', arguments: { id: 'no-such-block' } },
  ] }), refusedWith(/^Not written: call 2 \(email_remove_block\) was refused, so nothing was written: There is no block "no-such-block"/))
  assert.equal((await contentOf(prisma, draft)).revision, 3)
  assert.equal((await contentOf(prisma, draft)).document.root.props.accentColor, '#0f5c45')
  await assert.rejects(call(context, 'newsletter_content_edit', { campaignId: draft, baseRevision: 2, calls: [
    { name: 'email_set_style', arguments: { accentColor: '#112233' } },
  ] }), refusedWith(/^Not written: the email changed since revision 2 — it is at 3 now\./))

  assert.deepEqual((await auditActions(prisma, s.organizationId, draft)).map((entry) => entry.action), [
    'comms.newsletter.campaign_created', 'comms.newsletter.campaign_updated', 'comms.newsletter.campaign_updated',
  ], 'the subject a call changed leaves the campaign route\'s entry')
})

runDatabaseTest('duplicate and resend make drafts; the list reads in the home\'s order, searched and paged', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const context = toolContext(prisma, s, { userId: s.ownerId })
  const sent = await s.campaign({ listId: team.listId, name: 'October news' })

  const resent = await call(context, 'newsletter_campaign_resend', {
    campaignId: sent, unopened: true, newPeople: false, subject: 'In case you missed it',
  })
  const resendId = idOf(resent)
  assert.match(resent, new RegExp(`a resend of campaignId=${sent} to the people who did not open it`))
  const row = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: resendId } })
  assert.deepEqual([row.status, row.resendOfId, row.resendUnopened, row.resendNewPeople, row.listId, row.subject],
    ['draft', sent, true, false, team.listId, 'In case you missed it'])
  await assert.rejects(call(context, 'newsletter_campaign_resend', {
    campaignId: resendId, unopened: true, newPeople: false, subject: 'Again',
  }), refusedWith(/./), 'only a sent campaign is re-sent')

  const copy = idOf(await call(context, 'newsletter_campaign_duplicate', { campaignId: sent, name: 'November news' }))
  const copied = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: copy } })
  assert.deepEqual([copied.status, copied.name, copied.subject, copied.listId],
    ['draft', 'November news', 'New beans, and a table for two', team.listId])
  assert.deepEqual((await auditActions(prisma, s.organizationId, copy)).map((entry) => entry.action),
    ['comms.newsletter.campaign_created'])

  // The home's order: by when it went, is due or was last changed — not when it was made.
  await prisma.newsletterCampaign.update({ where: { id: resendId },
    data: { updatedAt: new Date(Date.now() + 3_600_000) } })
  const listed = await call(context, 'newsletter_campaign_list', { limit: 2 })
  const ids = [...listed.matchAll(/\(campaignId=([0-9a-f-]{36})\)/g)].map((match) => match[1])
  assert.deepEqual(ids, [resendId, copy], listed)
  assert.match(listed, /These are 1–2 of 3; pass cursor=2 for the next ones\./)
  const rest = await call(context, 'newsletter_campaign_list', { limit: 2, cursor: '2' })
  assert.deepEqual([...rest.matchAll(/\(campaignId=([0-9a-f-]{36})\)/g)].map((match) => match[1]), [sent])
  const found = await call(context, 'newsletter_campaign_list', { q: 'NOVEMBER' })
  assert.deepEqual([...found.matchAll(/\(campaignId=([0-9a-f-]{36})\)/g)].map((match) => match[1]), [copy])
  assert.match(await call(context, 'newsletter_campaign_list', { q: 'nothing like it' }), /## Campaigns\nNone\./)
})

runDatabaseTest('a design\'s words are in the language the person reads Nessie in when the model names none', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await seedTeam(prisma, s)
  await prisma.user.update({ where: { id: s.ownerId }, data: { preferences: { language: 'cs' } } })
  const context = toolContext(prisma, s, { userId: s.ownerId })
  assert.ok((await call(context, 'newsletter_design_list', { query: 'invitation' })).includes('Pozvánka'))
  assert.match(await call(context, 'newsletter_design_read', { designId: 'event-invite' }), /^event-invite \(event\): Pozvánka\./)
  assert.ok((await call(context, 'newsletter_design_list', { query: 'invitation', language: 'de' })).includes('Einladung'))
  const campaignId = idOf(await call(context, 'newsletter_campaign_create', { name: 'Open evening' }))
  await call(context, 'newsletter_design_use', { campaignId, baseRevision: 0, designId: 'event-invite' })
  const design = await loadNewsletterDesign('event-invite')
  assert.equal((await contentOf(prisma, campaignId)).row.subject, design?.copy.cs.subject)
})

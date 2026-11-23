import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { loadNewsletterDesign } from '@nessie/newsletter-designs'
import { newsletterBlocks } from '@nessie/schemas'

import { seedNewsletter } from './newsletter-follow-up-fixture.js'
import {
  auditActions, call, contentOf, idOf, refusedWith, revisionOf, seedTeam, toolContext,
} from './newsletter-tools-fixture.js'

// The design store and the brand for agents (docs/standards/newsletter.md →
// "Agents"): found in any language, read with the team's brand, started from
// over the revision read as the dialogs start one, and the brand changed as
// Settings › Brand changes it.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('an agent finds a design in any words, reads it with the brand and starts a draft from it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const team = await seedTeam(prisma, s)
  const context = toolContext(prisma, s, { userId: s.ownerId })

  for (const query of ['pozvánka', 'pozvanka', 'Einladung', 'invitaton']) {
    const found = await call(context, 'newsletter_design_list', { query, language: 'cs' })
    assert.ok(found.includes('- event-invite (event): Pozvánka.'), `${query}: ${found}`)
  }
  assert.match(await call(context, 'newsletter_design_list', { query: 'zzqx' }), /None match/)
  const events = await call(context, 'newsletter_design_list', { category: 'event' })
  assert.ok(!/\((?!event\))[a-z]+\):/.test(events.split('\n').slice(1).join('\n')), events)

  // The brand: a trade, the team's pages, one of its own pictures; one outside the folder is refused whole.
  await assert.rejects(call(context, 'newsletter_brand_update', { ownPictures: { 'hero-1': team.outside } }),
    refusedWith(/./))
  const changed = await call(context, 'newsletter_brand_update', {
    industry: 'food', socialLinks: [{ network: 'instagram', url: 'https://instagram.com/acme' }],
    ownPictures: { 'hero-1': team.beans },
  })
  assert.match(changed, /^Changed\. Trade food; 1 pages; 1 own pictures\./)
  const brand = await call(context, 'newsletter_brand_read')
  assert.match(brand, /Trade: food\./)
  assert.ok(brand.includes('instagram https://instagram.com/acme'), brand)
  assert.ok(brand.includes(`hero-1 ${team.beans}`), brand)
  assert.ok(brand.includes(`- ${team.beans}: "Beans.png"`), brand)
  assert.deepEqual((await auditActions(prisma, s.organizationId, s.teamId)).map((entry) => entry.action),
    ['comms.newsletter.settings_updated'])

  const read = await call(context, 'newsletter_design_read', { designId: 'event-invite', palette: 'emerald', language: 'de' })
  assert.match(read, /Chosen: scheme emerald, fonts 0, pictures food\./)
  assert.ok(read.includes('"accentColor":"#0f5c45"'), 'the email is the scheme named')
  assert.ok(read.includes('food/'), 'with the team\'s trade\'s pictures')
  await assert.rejects(call(context, 'newsletter_design_read', { designId: 'event-invite', palette: 'green' }),
    refusedWith(/^Not read: "green" is not one of event-invite's colour schemes: navy-gold, emerald/))
  await assert.rejects(call(context, 'newsletter_design_read', { designId: 'no-such' }),
    refusedWith(/^Not read: there is no design "no-such"/))

  const campaignId = idOf(await call(context, 'newsletter_campaign_create', { name: 'Open evening', listId: team.listId }))
  await call(context, 'newsletter_campaign_update', { campaignId, subject: 'Our own subject' })
  const used = await call(context, 'newsletter_design_use', {
    campaignId, baseRevision: 0, designId: 'event-invite', palette: 'emerald', fonts: 2, pictures: 'own', language: 'cs',
  })
  assert.equal(revisionOf(used), 1)
  const design = await loadNewsletterDesign('event-invite')
  const stored = await contentOf(prisma, campaignId)
  assert.equal(stored.document.root.props.accentColor, '#0f5c45')
  assert.equal(stored.document.root.props.headingFontFamily, design?.fonts[2]?.heading)
  assert.ok(newsletterBlocks(stored.document).some((block) => block.type === 'Hero' && block.props.pictureId === team.beans),
    'the team\'s own picture fills its place')
  assert.equal(stored.row.subject, 'Our own subject', 'a subject somebody wrote stays')
  assert.equal(stored.row.previewText, design?.copy.cs.previewText, 'the design\'s preview text fills the empty one')

  await assert.rejects(call(context, 'newsletter_design_use', { campaignId, baseRevision: 0, designId: 'event-invite' }),
    refusedWith(/^Not written: the email changed since revision 0 — it is at 1 now\./))
  const sent = await s.campaign({ listId: team.listId })
  await assert.rejects(call(context, 'newsletter_design_use', { campaignId: sent, baseRevision: 0, designId: 'plain-note' }),
    refusedWith(/^This campaign is no longer a draft/))
  assert.match(await call(context, 'newsletter_stock_list'), /A stockId is "<trade>\/<place>"/)
})

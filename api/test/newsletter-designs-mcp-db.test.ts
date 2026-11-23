import assert from 'node:assert/strict'
import test from 'node:test'

import { loadNewsletterDesign } from '@nessie/newsletter-designs'
import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_DESIGN_SOCIAL,
  NEWSLETTER_DESIGNER_BLOCK_REFERENCE,
  instantiateNewsletterDesign,
  newsletterBlocks,
  newsletterStockId,
  type NewsletterEmailDocument,
} from '@nessie/schemas'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import { z } from 'zod'

import { clientsNewsletterTools } from '../src/mcp/tools/clients-newsletter.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { newsletterWorld, picturesFolder, ROOT } from './newsletter-fixture.js'
import { connect } from './newsletter-mcp-fixture.js'

/*
 * The design store, the brand and every block over MCP
 * (docs/standards/newsletter.md → "Paired MCP programs"): an app finds a
 * design in any words, reads it with the team's brand, starts a draft's email
 * from it over the revision read, changes the brand through the one settings
 * tool, and writes and saves an email of all thirty-one kinds.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('the newsletter tools declare blocks once, in words, and stay small', () => {
  for (const tool of clientsNewsletterTools()) {
    const schema = JSON.stringify(toJsonSchemaCompat(z.object(tool.inputSchema), { strictUnions: true, pipeStrategy: 'input' }))
    assert.ok(schema.length < 20_000, `${tool.name} declares ${schema.length} characters`)
    assert.ok(tool.description.length < 400, `${tool.name}'s description is long`)
  }
  const contentSet = clientsNewsletterTools().find((tool) => tool.name === 'nessie_newsletter_content_set')
  assert.equal(contentSet?.inputSchema['blocks']?.description, NEWSLETTER_DESIGNER_BLOCK_REFERENCE)
  for (const type of NEWSLETTER_BLOCK_TYPES) assert.ok(NEWSLETTER_DESIGNER_BLOCK_REFERENCE.includes(`- ${type}:`), type)
})

dbTest('paired tools list and read designs, start an email from one, keep the brand and write every block', async (t) => {
  const f = await newsletterWorld(t)
  const { acrossTeam, call } = await connect(f)
  const list = await f.list('Subscribers', [])
  const { folder, picture, project, space } = await picturesFolder(f)
  await seedDefaultPolicies(f.prisma, f.seed.organizationId, f.seed.manager.id)
  await f.prisma.projectMember.create({ data: { projectId: project.id, userId: f.seed.manager.id } })
  await call('settings_update', { patch: { picturesFolder: { pageId: folder.id, spaceId: space.id } } })

  // Found by words in any language, misspelled; narrowed by kind.
  for (const query of ['pozvánka', 'invitaton', 'Einladung']) {
    const found = await call('design_list', { query, language: 'cs' })
    assert.ok(found.designs.some((entry: { id: string; name: string }) => entry.id === 'event-invite'
      && entry.name === 'Pozvánka'), `${query}: ${JSON.stringify(found)}`)
  }
  const all = await call('design_list')
  assert.equal(all.designs.length, all.total)
  assert.ok(all.total >= 51)
  const events = await call('design_list', { category: 'event' })
  assert.ok(events.designs.length > 0 && events.designs.every((entry: { category: string }) => entry.category === 'event'))
  assert.equal((await call('design_list', { category: 'nonsense' })).code, 'VALIDATION_ERROR')

  // The brand, through the one settings tool, and read back as the route reads it.
  const refused = await call('settings_update', { patch: { brand: { ownPictures: { 'hero-1': project.id } } } })
  assert.ok(refused.code, JSON.stringify(refused))
  const branded = await call('settings_update', { patch: { brand: {
    industry: 'food', ownPictures: { 'hero-1': picture.pageId },
    socialLinks: [{ network: 'instagram', url: 'https://instagram.com/acme' }],
  } } })
  assert.equal(branded.brand.industry, 'food', JSON.stringify(branded))
  assert.deepEqual((await f.get(`${ROOT}/settings`)).json().data.brand, branded.brand)
  assert.deepEqual((await call('settings_get')).brand, branded.brand)
  const stock = await call('stock_list')
  assert.ok(stock.industries.includes('food') && stock.places.some((place: { id: string }) => place.id === 'hero-1'))

  const read = await call('design_get', { designId: 'event-invite', palette: 'emerald', fonts: 1, language: 'de' })
  assert.deepEqual(read.choice, { fonts: 1, palette: 'emerald', pictures: 'food' })
  assert.equal(read.email.style.accentColor, '#0f5c45')
  assert.equal(read.name, 'Einladung')
  assert.ok(read.places.includes('hero-1'))
  assert.equal((await call('design_get', { designId: 'event-invite', palette: 'green' })).code, 'VALIDATION_ERROR')
  assert.equal((await call('design_get', { designId: 'nothing-here' })).code, 'VALIDATION_ERROR')

  // Started from a design as Write the email starts one: the email, then the subject and preview nobody wrote.
  const created = await call('campaign_create', { name: 'Open evening', listId: list.id })
  const used = await call('design_use', { campaignId: created.id, baseRevision: created.contentRevision,
    designId: 'event-invite', palette: 'emerald', pictures: 'own', language: 'cs' })
  assert.equal(used.contentRevision, created.contentRevision + 1, JSON.stringify(used))
  const design = await loadNewsletterDesign('event-invite')
  assert.equal(used.subject, design?.copy.cs.subject)
  const stored = (await f.get(`${ROOT}/campaigns/${created.id}`)).json().data
  assert.equal(stored.subject, design?.copy.cs.subject)
  assert.equal(stored.previewText, design?.copy.cs.previewText)
  const blocks = newsletterBlocks(stored.content as NewsletterEmailDocument)
  assert.ok(blocks.some((block) => block.type === 'Hero' && block.props.pictureId === picture.pageId),
    'the team\'s own picture is in its place')
  assert.equal((await call('design_use', { campaignId: created.id, baseRevision: created.contentRevision,
    designId: 'plain-note' })).code, 'NEWSLETTER_CONTENT_CONFLICT')
  assert.equal((await acrossTeam('design_use', { campaignId: created.id, baseRevision: used.contentRevision,
    designId: 'plain-note' })).code, 'NEWSLETTER_CAMPAIGN_NOT_FOUND')

  // Every one of the thirty-one kinds, written in the designer's form and saved as a template as stored.
  const full = await loadNewsletterDesign('full-edition')
  assert.ok(full)
  const palette = full.palettes[0]!
  const authored = full.build({ c: palette, social: NEWSLETTER_DESIGN_SOCIAL, w: full.copy['en-GB'],
    picture: (slot) => ({ pictureId: null, stockId: newsletterStockId('food', slot) }) })
  const written = await call('content_set', { campaignId: created.id, baseRevision: used.contentRevision, blocks: authored })
  assert.equal(written.contentRevision, used.contentRevision + 1, JSON.stringify(written).slice(0, 400))
  const everything = (await f.get(`${ROOT}/campaigns/${created.id}`)).json().data.content as NewsletterEmailDocument
  assert.deepEqual([...new Set(newsletterBlocks(everything).map((block) => block.type))].sort(),
    [...NEWSLETTER_BLOCK_TYPES].sort())
  const document = instantiateNewsletterDesign(full, { industry: 'food', language: 'en-GB' }).document
  const template = await call('template_save', { name: 'Every block', content: document })
  assert.ok(template.id, JSON.stringify(template).slice(0, 400))
  const saved = (await call('templates_list')).templates.find((entry: { id: string }) => entry.id === template.id)
  assert.deepEqual([...new Set(newsletterBlocks(saved.content).map((block) => block.type))].sort(),
    [...NEWSLETTER_BLOCK_TYPES].sort())
})

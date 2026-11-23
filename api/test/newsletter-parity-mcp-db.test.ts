import assert from 'node:assert/strict'
import test from 'node:test'

import { newsletterBlocks, type NewsletterEmailDocument } from '@nessie/schemas'
import { z } from 'zod'

import { clientsNewsletterTools } from '../src/mcp/tools/clients-newsletter.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { newsletterWorld, picturesFolder, PNG, ROOT } from './newsletter-fixture.js'
import { connect } from './newsletter-mcp-fixture.js'

/*
 * What a paired program can do that a person clicks in Clients › Newsletter
 * (docs/standards/newsletter-agent-parity.md), through the real `/mcp`
 * endpoint: the pictures as the picker lists them, Write the email on a draft
 * that exists, one change at a time as the designer makes it, a template saved
 * from a campaign under the shared name rule, and a challenge provider that
 * cannot silently lose its secret.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const tool = (name: string) => clientsNewsletterTools().find((entry) => entry.name === name) ?? assert.fail(name)

test('a schedule takes an offset as a person would write it, and the language says what it is for', () => {
  const schedule = z.object(tool('nessie_newsletter_campaign_schedule').inputSchema)
  const campaignId = '6f0f3f0e-0000-4000-8000-000000000000'
  assert.equal(schedule.safeParse({ campaignId, at: '2026-12-01T09:00:00+01:00', language: 'cs' }).success, true)
  assert.equal(schedule.safeParse({ campaignId, at: '2026-12-01T08:00:00Z', language: 'cs' }).success, true)
  assert.equal(schedule.safeParse({ campaignId, at: 'next Tuesday', language: 'cs' }).success, false)
  for (const name of ['nessie_newsletter_campaign_send', 'nessie_newsletter_campaign_schedule',
    'nessie_newsletter_campaign_test_send']) {
    assert.match(tool(name).inputSchema['language']?.description ?? '', /footer/, name)
  }
})

dbTest('paired tools start a draft again, edit it a block at a time, and keep the shared rules', async (t) => {
  const f = await newsletterWorld(t)
  const { call } = await connect(f)
  const { file, folder, picture, project, space } = await picturesFolder(f)
  await seedDefaultPolicies(f.prisma, f.seed.organizationId, f.seed.manager.id)
  await f.prisma.projectMember.createMany({ data: [{ projectId: project.id, userId: f.seed.manager.id }],
    skipDuplicates: true })
  await call('settings_update', { patch: { picturesFolder: { pageId: folder.id, spaceId: space.id } } })

  // Every picture of the folder the person may read, newest first, as the picker lists them.
  const later = await file('a-later.png', 'image/png', PNG)
  await f.prisma.knowledgePage.update({ where: { id: later.pageId },
    data: { createdAt: new Date(Date.now() + 60_000) } })
  assert.deepEqual((await call('pictures_list')).pictures,
    [{ id: later.pageId, name: 'a-later.png' }, { id: picture.pageId, name: 'cup.png' }])

  // A template from a campaign, by id; a name the team uses already is refused by the shared save.
  const source = await call('campaign_create', { name: 'Source' })
  const written = await call('content_set', { campaignId: source.id, baseRevision: source.contentRevision, blocks: [
    { type: 'Heading', text: 'From the source' }, { type: 'Text', text: 'Its **own** words.' },
  ] })
  const template = await call('template_save', { campaignId: source.id, name: 'House style' })
  assert.ok(template.id, JSON.stringify(template))
  const sourceContent = (await f.get(`${ROOT}/campaigns/${source.id}`)).json().data.content
  assert.deepEqual(template.content, sourceContent)
  const taken = await call('template_save', { campaignId: source.id, name: '  HOUSE style' })
  assert.equal(taken.code, 'NEWSLETTER_TEMPLATE_NAME_TAKEN', JSON.stringify(taken))
  assert.match(taken.error, /already has a template called "HOUSE style"/)
  assert.equal((await call('template_save', { name: 'Neither' })).code, 'VALIDATION_ERROR')
  assert.equal((await f.send('POST', `${ROOT}/templates`, { content: sourceContent, name: 'house style' })).statusCode,
    400, 'the route takes the same rule')

  // Write the email on a draft that exists: a template's, then another campaign's, over the revision read.
  const draft = await call('campaign_create', { name: 'Draft' })
  const started = await call('content_start', { campaignId: draft.id, baseRevision: draft.contentRevision,
    templateId: template.id })
  assert.equal(started.contentRevision, draft.contentRevision + 1, JSON.stringify(started))
  assert.deepEqual((await f.get(`${ROOT}/campaigns/${draft.id}`)).json().data.content, template.content)
  assert.equal((await call('content_start', { campaignId: draft.id, baseRevision: draft.contentRevision,
    fromCampaignId: source.id })).code, 'NEWSLETTER_CONTENT_CONFLICT')
  assert.equal((await call('content_start', { campaignId: draft.id, baseRevision: started.contentRevision }))
    .code, 'VALIDATION_ERROR')

  // What the draft still needs, and its block ids, then one change at a time.
  const read = await call('campaign_get', { campaignId: draft.id })
  assert.deepEqual(read.needs, ['recipients', 'sender', 'subject'], JSON.stringify(read.needs))
  const headingId = read.designer.blocks[0].id as string
  const edited = await call('content_edit', { campaignId: draft.id, baseRevision: started.contentRevision, calls: [
    { name: 'email_update_block', arguments: { id: headingId, text: 'Changed heading' } },
    { name: 'email_insert_block', arguments: { block: { type: 'Button', label: 'Book' }, after: headingId } },
    { name: 'email_set_subject', arguments: { subject: 'A new subject' } },
  ] })
  assert.equal(edited.contentRevision, started.contentRevision + 1, JSON.stringify(edited))
  assert.equal(edited.subject, 'A new subject')
  const stored = (await f.get(`${ROOT}/campaigns/${draft.id}`)).json().data
  assert.equal(stored.subject, 'A new subject')
  const blocks = newsletterBlocks(stored.content as NewsletterEmailDocument)
  assert.deepEqual(blocks.map((block) => block.type), ['Heading', 'Button', 'Text'])
  const refused = await call('content_edit', { campaignId: draft.id, baseRevision: edited.contentRevision, calls: [
    { name: 'email_set_style', arguments: { accentColor: '#112233' } },
    { name: 'email_move_block', arguments: { id: 'nowhere' } },
  ] })
  assert.equal(refused.code, 'VALIDATION_ERROR', JSON.stringify(refused))
  assert.match(refused.error, /^call 2 \(email_move_block\) was refused, so nothing was written/)
  assert.equal((await f.get(`${ROOT}/campaigns/${draft.id}`)).json().data.contentRevision, edited.contentRevision)
  assert.equal((await call('content_edit', { campaignId: draft.id, baseRevision: written.contentRevision, calls: [
    { name: 'email_set_style', arguments: { accentColor: '#112233' } },
  ] })).code, 'NEWSLETTER_CONTENT_CONFLICT')

  // Another challenge provider without its secret would erase the held one: refused, the secret kept.
  const held = await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'turnstile', secret: 'turnstile-secret-0x4AAAAAAA', siteKey: '0x4AAAAAAAsite' },
  })
  assert.equal(held.statusCode, 200, held.body)
  const moved = await call('settings_update', { patch: { challenge: { provider: 'hcaptcha', siteKey: 'hc-site' } } })
  assert.equal(moved.code, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED', JSON.stringify(moved))
  assert.equal(new URL(moved.challengeSettingsUrl).searchParams.get('tab'), 'settings')
  assert.deepEqual((await f.get(`${ROOT}/settings`)).json().data.challenge,
    { provider: 'turnstile', secretSet: true, siteKey: '0x4AAAAAAAsite' })
  // The same provider keeps its secret; null removes protection, as it says.
  assert.equal((await call('settings_update', { patch: { challenge: { provider: 'turnstile', siteKey: '0x4AAAAAAAnew' } } }))
    .challenge.secretSet, true)
  assert.equal((await call('settings_update', { patch: { challenge: null } })).challenge, null)
})

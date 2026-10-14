import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_LIMITS,
  NewsletterCampaignSchema,
  NewsletterCampaignsResponseSchema,
  NewsletterTemplateSchema,
  NewsletterTemplatesResponseSchema,
} from '@nessie/schemas'

import { email, newsletterWorld, ROOT } from './newsletter-fixture.js'

/**
 * Clients › Newsletter campaigns and templates (docs/standards/newsletter.md)
 * against real Postgres: a campaign is its team's, a draft is edited freely
 * and anything else is the record of what went out, every stored email is
 * parsed and reduced, and a content write carries the revision it was made
 * over.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const campaigns = async (f: Awaited<ReturnType<typeof newsletterWorld>>) =>
  NewsletterCampaignsResponseSchema.parse((await f.get(`${ROOT}/campaigns`)).json().data).campaigns

dbTest('a campaign is the team’s: every member reads and changes it, and another team cannot name it', async (t) => {
  const f = await newsletterWorld(t)
  const list = await f.list('Spring newsletter', [])
  const created = await f.create({ listId: list.id, name: '  Jarní zpravodaj ' })
  assert.equal(created.name, 'Jarní zpravodaj')
  assert.equal(created.status, 'draft'); assert.equal(created.counts, null); assert.equal(created.hasContent, false)
  assert.equal(created.sender, null); assert.equal(created.sendContext, null); assert.equal(created.contentRevision, 0)

  // A colleague in the team reads and edits it.
  f.as(f.seed.responder.id)
  assert.deepEqual((await campaigns(f)).map((row) => row.id), [created.id])
  const renamed = await f.send('PATCH', `${ROOT}/campaigns/${created.id}`, { subject: 'Co je nového' })
  assert.equal(renamed.statusCode, 200); assert.equal(renamed.json().data.subject, 'Co je nového')

  // Nobody outside it can name it by any route; each answers as a missing campaign.
  f.as(f.seed.outsider.id)
  assert.deepEqual(await campaigns(f), [])
  const campaign = `${ROOT}/campaigns/${created.id}`
  for (const refused of [
    await f.get(campaign),
    await f.send('PATCH', campaign, { name: 'Taken over' }),
    await f.send('PUT', `${campaign}/content`, { baseRevision: 0, content: email() }),
    await f.send('DELETE', campaign, { delete: true }),
    await f.send('POST', `${campaign}/duplicate`, { name: 'Copy' }),
    await f.send('POST', `${campaign}/audience`, {}),
    await f.send('POST', `${campaign}/send`, { language: 'en-GB' }),
    await f.send('POST', `${campaign}/schedule`, { at: new Date(Date.now() + 3_600_000).toISOString(), language: 'cs' }),
    await f.send('POST', `${campaign}/unschedule`, {}),
    await f.send('POST', `${campaign}/test`, { language: 'en-GB' }),
    await f.send('POST', `${campaign}/resend`, { newPeople: true, subject: 'Again', unopened: false }),
    await f.get(`${campaign}/report`),
    await f.get(`${campaign}/recipients`),
    await f.send('POST', `${ROOT}/campaigns`, { listId: null, name: 'From theirs', start: { campaignId: created.id, kind: 'campaign' } }),
  ]) {
    assert.equal(refused.statusCode, 404, refused.body)
    assert.equal(refused.json().error.code, 'NEWSLETTER_CAMPAIGN_NOT_FOUND')
  }
  // Their own team's list is theirs; this team's is not a list to them.
  assert.equal((await f.send('POST', `${ROOT}/campaigns`, { listId: list.id, name: 'Theirs', start: { kind: 'blank' } }))
    .json().error.code, 'NEWSLETTER_LIST_NOT_FOUND')
  assert.equal((await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: created.id } })).name, 'Jarní zpravodaj')

  // A change is a person's, from the admin: no origin, or a form post, changes nothing.
  f.as(f.seed.manager.id)
  assert.equal((await f.app.inject({ method: 'PATCH', url: campaign, payload: { name: 'x' } })).statusCode, 403)
  assert.equal((await f.send('DELETE', campaign)).statusCode, 415)
  assert.equal((await f.send('DELETE', campaign, {})).statusCode, 400)

  const audit = await f.prisma.auditLog.findMany({ where: { resourceId: created.id }, select: { action: true } })
  assert.deepEqual(audit.map((row) => row.action).sort(),
    ['comms.newsletter.campaign_created', 'comms.newsletter.campaign_updated'])

  // While the mail provider says "not now" a campaign says so, and until when; after that it is just sending.
  const until = new Date(Date.now() + 600_000)
  const pause = (pausedUntil: Date) => f.prisma.newsletterCampaign.update({
    where: { id: created.id }, data: { pauseReason: 'providerLimit', pausedUntil, sentAt: new Date(), status: 'sending' },
  })
  await pause(until)
  assert.deepEqual((await f.campaign(created.id)).paused, { reason: 'providerLimit', until: until.toISOString() })
  assert.deepEqual((await campaigns(f)).map((row) => row.paused?.reason), ['providerLimit'])
  await pause(new Date(Date.now() - 1000))
  assert.equal((await f.campaign(created.id)).paused, null)
})

dbTest('a new campaign starts blank, from content, from a saved template or from another campaign’s email', async (t) => {
  const f = await newsletterWorld(t)
  const blank = await f.create({ start: { kind: 'blank' } })
  assert.deepEqual(blank.content.content, []); assert.equal(blank.hasContent, false)

  // What a browser or an agent hands over is reduced before it is stored.
  const dirty = email()
  dirty.content[1] = {
    props: { html: '<p onclick="x()">Hi <script>steal()</script><a href="javascript:x()">there</a> <b>friend</b></p>', id: 'text' },
    type: 'Text',
  }
  const fromContent = await f.create({ start: { content: { ...dirty, zones: {} }, kind: 'content' } })
  assert.equal(fromContent.hasContent, true)
  const text = fromContent.content.content[1]
  assert.ok(text?.type === 'Text' && text.props.html === '<p>Hi <a>there</a> friend</p>')
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: fromContent.id } })
  assert.deepEqual(Object.keys(stored.content as object).sort(), ['content', 'root'])
  assert.ok(!JSON.stringify(stored.content).includes('script'))

  const saved = await f.send('POST', `${ROOT}/templates`, { content: email({ button: 'https://acme.test/saved' }), name: 'Monthly' })
  assert.equal(saved.statusCode, 201)
  const template = NewsletterTemplateSchema.parse(saved.json().data)
  const fromTemplate = await f.create({ start: { kind: 'template', templateId: template.id } })
  assert.deepEqual(fromTemplate.content, template.content)

  // Another campaign's email is copied; how that campaign was addressed is not.
  await f.send('PATCH', `${ROOT}/campaigns/${fromContent.id}`, { subject: 'Theirs', fromName: 'Acme' })
  const fromCampaign = await f.create({ name: 'Copy of the email', start: { campaignId: fromContent.id, kind: 'campaign' } })
  assert.deepEqual(fromCampaign.content, fromContent.content)
  assert.equal(fromCampaign.subject, ''); assert.equal(fromCampaign.fromName, ''); assert.equal(fromCampaign.contentRevision, 0)

  // The lists read every campaign without its email, newest first.
  const listed = await campaigns(f)
  assert.deepEqual(listed.map((row) => row.id), [fromCampaign.id, fromTemplate.id, fromContent.id, blank.id])
  assert.deepEqual(listed.map((row) => row.hasContent), [true, true, true, false])
  assert.ok(listed.every((row) => !('content' in row)))

  for (const [start, code, status] of [
    [{ kind: 'template', templateId: '6f0f3f0e-0000-4000-8000-000000000000' }, 'NEWSLETTER_TEMPLATE_NOT_FOUND', 404],
    [{ campaignId: '6f0f3f0e-0000-4000-8000-000000000000', kind: 'campaign' }, 'NEWSLETTER_CAMPAIGN_NOT_FOUND', 404],
    [{ content: { content: 'no', root: {} }, kind: 'content' }, 'VALIDATION_ERROR', 400],
    [{ kind: 'preset' }, 'VALIDATION_ERROR', 400],
  ] as const) {
    const refused = await f.send('POST', `${ROOT}/campaigns`, { listId: null, name: 'No', start })
    assert.equal(refused.statusCode, status, refused.body); assert.equal(refused.json().error.code, code)
  }
  // A template of another team is not a template.
  f.as(f.seed.outsider.id)
  assert.equal((await f.send('POST', `${ROOT}/campaigns`, {
    listId: null, name: 'No', start: { kind: 'template', templateId: template.id },
  })).json().error.code, 'NEWSLETTER_TEMPLATE_NOT_FOUND')
})

dbTest('a content write carries the revision it was made over, and only a draft is written', async (t) => {
  const f = await newsletterWorld(t)
  const created = await f.create()
  const content = `${ROOT}/campaigns/${created.id}/content`
  const first = await f.send('PUT', content, { baseRevision: 0, content: email() })
  assert.equal(first.statusCode, 200); assert.deepEqual(first.json().data, { contentRevision: 1 })

  // A second editor still on revision 0 is told to reload; the first editor's email stands.
  const stale = await f.send('PUT', content, { baseRevision: 0, content: email({ button: 'https://acme.test/other' }) })
  assert.equal(stale.statusCode, 409); assert.equal(stale.json().error.code, 'NEWSLETTER_CONTENT_CONFLICT')
  assert.deepEqual(stale.json().error.details, { contentRevision: 1 })
  assert.deepEqual((await f.campaign(created.id)).content, email())

  const dirty = email()
  dirty.content[1] = { props: { html: '<p style="text-align:center;color:red">Ahoj<img src=x onerror=y></p>', id: 'text' }, type: 'Text' }
  assert.deepEqual((await f.send('PUT', content, { baseRevision: 1, content: dirty })).json().data, { contentRevision: 2 })
  const reduced = (await f.campaign(created.id)).content.content[1]
  assert.ok(reduced?.type === 'Text' && reduced.props.html === '<p style="text-align:center">Ahoj</p>')

  for (const [payload, field] of [
    [{ baseRevision: 2, content: { ...email(), root: { props: { ...email().root.props, accentColor: 'red' } } } }, 'colour'],
    [{ baseRevision: 2, content: { content: [email().content[0], email().content[0]], root: email().root } }, 'two blocks, one id'],
    [{ content: email() }, 'no revision'],
  ] as const) {
    assert.equal((await f.send('PUT', content, payload)).statusCode, 400, field)
  }
  // More than one email stores is refused whole, never trimmed.
  const filler = `<p>${'x'.repeat(19_990)}</p>`
  const huge = { content: Array.from({ length: 30 }, (_, index) => ({ props: { html: filler, id: `t-${index}` }, type: 'Text' })), root: email().root }
  assert.ok(JSON.stringify(huge).length > NEWSLETTER_LIMITS.contentBytes)
  const tooLarge = await f.send('PUT', content, { baseRevision: 2, content: huge })
  assert.equal(tooLarge.statusCode, 400); assert.equal(tooLarge.json().error.code, 'VALIDATION_ERROR')
  assert.equal((await f.campaign(created.id)).contentRevision, 2)

  // Once it is no longer a draft the email is the record of what went out.
  await f.prisma.newsletterCampaign.update({ where: { id: created.id }, data: { status: 'sent', sentAt: new Date() } })
  const late = await f.send('PUT', content, { baseRevision: 2, content: email() })
  assert.equal(late.statusCode, 409); assert.equal(late.json().error.code, 'NEWSLETTER_NOT_DRAFT')
})

dbTest('a draft is edited, duplicated and deleted; a sent campaign keeps everything but its name and its agent', async (t) => {
  const f = await newsletterWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const list = await f.list('Regulars', ['r1', 'r2'])
  const other = await f.list('Wholesale', ['r1'])
  const sender = await f.mailbox('News')
  const foreign = await f.mailbox('Sales news', { teamId: f.seed.teamB })
  const agent = await f.agent('Juno')
  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  assert.deepEqual(draft.sender, { address: sender.address, connectionId: sender.id, label: 'News' })
  const campaign = `${ROOT}/campaigns/${draft.id}`
  // The next campaign is from whoever the last one was from: a monthly letter needs no choosing.
  const next = await f.create({ name: 'November news' })
  assert.deepEqual([next.sender?.connectionId, next.fromName], [sender.id, 'Acme Coffee'])
  assert.equal((await f.send('DELETE', `${ROOT}/campaigns/${next.id}`, { delete: true })).statusCode, 204)

  // What a patch names must be this team's, and usable by the person.
  for (const [patch, code] of [
    [{ listId: (await f.list('Theirs', [], f.seed.teamB)).id }, 'NEWSLETTER_LIST_NOT_FOUND'],
    [{ senderConnectionId: foreign.id }, 'NEWSLETTER_SENDER_UNAVAILABLE'],
    [{ agentId: (await f.agent('Private', { visibility: 'private' })).id }, 'NEWSLETTER_AGENT_NOT_ALLOWED'],
  ] as const) {
    assert.equal((await f.send('PATCH', campaign, patch)).json().error.code, code)
  }
  assert.equal((await f.send('PATCH', campaign, {})).statusCode, 400)
  assert.equal((await f.send('PATCH', campaign, { status: 'sent' })).statusCode, 400)

  // A new list is a new audience: the one worked out for the old list is dropped.
  assert.equal((await f.audience(draft.id)).at(-1)?.recipients, 2)
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 2)
  const moved = NewsletterCampaignSchema.parse((await f.send('PATCH', campaign, { agentId: agent.id, listId: other.id })).json().data)
  assert.equal(moved.listId, other.id); assert.equal(moved.agentId, agent.id)
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 0)
  const dropped = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(dropped.audienceState, 'none'); assert.equal(dropped.audienceProgress, null); assert.equal(dropped.recipientCount, 0)
  // The same list again is no change, and keeps what was worked out.
  await f.audience(draft.id)
  await f.send('PATCH', campaign, { listId: other.id, subject: 'Wholesale news' })
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 1)

  // A copy carries the email, subject, sender and list; never the audience, the agent or the outcome.
  const copied = await f.send('POST', `${campaign}/duplicate`, { name: 'November news' })
  assert.equal(copied.statusCode, 201)
  const copy = NewsletterCampaignSchema.parse(copied.json().data)
  assert.notEqual(copy.id, draft.id); assert.equal(copy.name, 'November news'); assert.equal(copy.status, 'draft')
  assert.deepEqual([copy.subject, copy.previewText, copy.fromName, copy.listId, copy.sender?.connectionId, copy.agentId],
    ['Wholesale news', 'This month', 'Acme Coffee', other.id, sender.id, null])
  assert.deepEqual(copy.content, moved.content); assert.equal(copy.resend, null)
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: copy.id } }), 0)

  // Sent: the name and who follows up may still change; nothing else, and it is never deleted.
  await f.markSent(draft.id)
  for (const patch of [{ subject: 'Rewritten' }, { listId: list.id }, { senderConnectionId: null }, { fromName: 'x' }, { previewText: 'x' }]) {
    const refused = await f.send('PATCH', campaign, patch)
    assert.equal(refused.statusCode, 409); assert.equal(refused.json().error.code, 'NEWSLETTER_NOT_DRAFT')
  }
  const kept = NewsletterCampaignSchema.parse((await f.send('PATCH', campaign, { agentId: null, name: 'October (sent)' })).json().data)
  assert.deepEqual([kept.name, kept.agentId, kept.subject, kept.status], ['October (sent)', null, 'Wholesale news', 'sent'])
  assert.deepEqual(kept.counts, { bounced: 0, clicked: 0, failed: 0, opened: 0, recipients: 1, sent: 1, unsubscribedAll: 0, unsubscribedList: 0 })
  const refused = await f.send('DELETE', campaign, { delete: true })
  assert.equal(refused.statusCode, 409); assert.equal(refused.json().error.code, 'NEWSLETTER_NOT_DRAFT')

  assert.equal((await f.send('DELETE', `${ROOT}/campaigns/${copy.id}`, { delete: true })).statusCode, 204)
  assert.equal((await f.get(`${ROOT}/campaigns/${copy.id}`)).statusCode, 404)
  assert.deepEqual((await campaigns(f)).map((row) => row.id), [draft.id])

  // A mailbox that left the team is no longer the campaign's sender.
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { teamId: f.seed.teamB } })
  assert.equal((await f.campaign(draft.id)).sender, null)
})

dbTest('templates are the team’s saved designs, reduced like any email and kept up to a limit', async (t) => {
  const f = await newsletterWorld(t)
  const templates = async () =>
    NewsletterTemplatesResponseSchema.parse((await f.get(`${ROOT}/templates`)).json().data).templates
  assert.deepEqual(await templates(), [])
  const dirty = email()
  dirty.content[1] = { props: { html: '<p>Vítejte<iframe src="https://evil.test"></iframe></p>', id: 'text' }, type: 'Text' }
  const first = NewsletterTemplateSchema.parse((await f.send('POST', `${ROOT}/templates`, { content: dirty, name: ' Welcome ' })).json().data)
  assert.equal(first.name, 'Welcome')
  assert.ok(first.content.content[1]?.type === 'Text' && first.content.content[1].props.html === '<p>Vítejte</p>')
  const second = NewsletterTemplateSchema.parse((await f.send('POST', `${ROOT}/templates`, { content: email(), name: 'Monthly' })).json().data)
  assert.deepEqual((await templates()).map((row) => row.id).sort(), [first.id, second.id].sort())
  assert.equal((await f.send('POST', `${ROOT}/templates`, { content: email(), name: '' })).statusCode, 400)

  // Another team sees none of them and cannot delete one.
  f.as(f.seed.outsider.id)
  assert.deepEqual(await templates(), [])
  const foreign = await f.send('DELETE', `${ROOT}/templates/${first.id}`, { delete: true })
  assert.equal(foreign.statusCode, 404); assert.equal(foreign.json().error.code, 'NEWSLETTER_TEMPLATE_NOT_FOUND')

  f.as(f.seed.responder.id)
  assert.equal((await f.send('DELETE', `${ROOT}/templates/${first.id}`, { delete: true })).statusCode, 204)
  assert.equal((await f.send('DELETE', `${ROOT}/templates/${first.id}`, { delete: true })).statusCode, 404)
  assert.deepEqual((await templates()).map((row) => row.id), [second.id])

  // At the limit the next one is refused; the team's own count, not the table's.
  await f.prisma.newsletterTemplate.createMany({ data: Array.from({ length: NEWSLETTER_LIMITS.templatesPerTeam - 1 }, (_, index) => ({
    organizationId: f.seed.organizationId, teamId: f.seed.teamA, name: `Filler ${index}`, content: email() as object,
  })) })
  const full = await f.send('POST', `${ROOT}/templates`, { content: email(), name: 'One too many' })
  assert.equal(full.statusCode, 409); assert.equal(full.json().error.code, 'NEWSLETTER_TEMPLATE_LIMIT')
  f.as(f.seed.outsider.id)
  assert.equal((await f.send('POST', `${ROOT}/templates`, { content: email(), name: 'Theirs' })).statusCode, 201)
})

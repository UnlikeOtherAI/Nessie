import assert from 'node:assert/strict'
import test from 'node:test'

import { SmtpError } from '@nessie/agent-mail'
import { UoaRosterIdentityError, UoaRosterUnavailableError, type LiveTeamPersonWithName } from '@nessie/team-admin'
import {
  NEWSLETTER_SEND_TOPIC,
  NewsletterCampaignReportSchema,
  NewsletterCampaignSchema,
  NewsletterSendContextSchema,
  emptyNewsletterSkipped,
} from '@nessie/schemas'

import { CustomerProviderError } from '../src/services/comms/customer-provider.js'
import { API_ORIGIN, email, newsletterWorld, picturesFolder, PNG, ROOT, type NewsletterWorld } from './newsletter-fixture.js'
import { UOA_IDENTITY } from './comms-contacts-fixture.js'

/**
 * A campaign on its way out (docs/standards/newsletter.md → "The people are
 * the CRM's", "Sending") against real Postgres and a stub CRM: the audience
 * is read as the person asking, a slice a request, with every reason somebody
 * is left out; admission is one step that either refuses or fixes what is
 * sent; and a resend goes to the people the original missed.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const future = () => new Date(Date.now() + 3_600_000).toISOString()

/** A list of two people and a mailbox: the least a campaign can be sent with. */
const ready = async (f: NewsletterWorld) => {
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const list = await f.list('Regulars', ['r1', 'r2'])
  const sender = await f.mailbox('News')
  return { list, sender }
}

dbTest('the audience is read from the CRM a slice a request, and everyone left out is counted with the reason', async (t) => {
  const f = await newsletterWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  f.person('r3', 'Hidden from the sender'); f.crm.hidden.add('r3')
  f.person('r4', 'Nobody Home', [])
  f.person('r5', 'Jana again', [' R1@Example.test '])
  f.person('r6', 'Left this list'); f.person('r7', 'Bounced before'); f.person('r8', 'Left everything')
  f.person('r9', 'Left another list')
  f.person('r10', '山田 太郎', ['not an address', 'R10@Example.test'])
  const list = await f.list('Regulars', ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11-gone-from-crm'])
  const otherList = await f.list('Wholesale', [])
  // A member added under a CRM the team has since left is nobody.
  const oldCrm = await f.prisma.commsCrmAuthority.findFirstOrThrow({ where: { teamId: f.seed.teamB } })
  await f.join(list.id, ['legacy-1'], oldCrm.id)
  const skip = (address: string, kind: 'bounced' | 'unsubscribed', scopeKey: string) =>
    f.prisma.newsletterSuppression.create({ data: {
      organizationId: f.seed.organizationId, teamId: f.seed.teamA, email: address, kind, scopeKey,
      listId: scopeKey === 'all' ? null : scopeKey,
    } })
  await skip('r6@example.test', 'unsubscribed', list.id)
  await skip('r7@example.test', 'bounced', 'all')
  await skip('r8@example.test', 'unsubscribed', 'all')
  await skip('r9@example.test', 'unsubscribed', otherList.id)
  const sender = await f.mailbox('News')
  const draft = await f.draft({ listId: list.id, senderId: sender.id })

  // Three members a request, one step each: the admin asks again until it is ready.
  Object.assign(f.world.limits, { budgetMs: 0, read: 3 })
  const answers = await f.audience(draft.id)
  assert.deepEqual(answers.map((answer) => [answer.state, answer.looked, answer.total]), [
    ['resolving', 3, 11], ['resolving', 6, 11], ['resolving', 9, 11], ['resolving', 11, 11], ['ready', 11, 11],
  ])
  assert.deepEqual(answers.map((answer) => answer.recipients), [2, 2, 3, 4, 4])
  const expected = { bounced: 1, duplicate: 1, noEmail: 1, unreadable: 2, unsubscribed: 2 }
  assert.deepEqual(answers.at(-1), { looked: 11, recipients: 4, skipped: expected, state: 'ready', total: 11 })

  const rows = await f.prisma.newsletterRecipient.findMany({ where: { campaignId: draft.id }, orderBy: { email: 'asc' } })
  assert.deepEqual(rows.map((row) => [row.email, row.name, row.providerRecordId, row.state]), [
    ['r10@example.test', '山田 太郎', 'r10', 'pending'],
    ['r1@example.test', 'Jana Nováková', 'r1', 'pending'],
    ['r2@example.test', 'Marek Horák', 'r2', 'pending'],
    ['r9@example.test', 'Left another list', 'r9', 'pending'],
  ])
  assert.ok(rows.every((row) => row.authorityId === f.authority.id && row.teamId === f.seed.teamA))
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(stored.recipientCount, 4); assert.equal(stored.audienceState, 'ready')
  // Each member was read from the CRM as the caller, and nobody under the old CRM was asked for.
  const read = f.crm.calls.filter((call) => call.method === 'get').map((call) => call.args)
  assert.equal(read.includes('legacy-1'), false); assert.equal(new Set(read).size, 11)

  // Asked again it answers what is known; started over it reads the list again and counts nobody twice.
  assert.equal((await f.audience(draft.id)).length, 1)
  Object.assign(f.world.limits, { budgetMs: 5_000, read: 24 })
  assert.deepEqual(await f.audience(draft.id, true), [{ looked: 11, recipients: 4, skipped: expected, state: 'ready', total: 11 }])
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 4)

  // A colleague's audience is their own reading: asking as them starts it over as them.
  f.as(f.seed.responder.id)
  f.crm.hidden.delete('r3')
  const theirs = (await f.audience(draft.id)).at(-1)
  assert.deepEqual([theirs?.recipients, theirs?.skipped.unreadable], [5, 1])
  const progress = (await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })).audienceProgress
  assert.equal((progress as { byUserId: string }).byUserId, f.seed.responder.id)

  // No list, no audience; a team with no CRM has nobody on any list.
  const unaddressed = await f.create()
  const refused = await f.send('POST', `${ROOT}/campaigns/${unaddressed.id}/audience`, {})
  assert.equal(refused.statusCode, 409); assert.equal(refused.json().error.code, 'NEWSLETTER_NOT_READY')
  assert.deepEqual(refused.json().error.details, { missing: ['recipients'] })
  await f.prisma.commsCrmAuthority.delete({ where: { id: f.authority.id } })
  assert.deepEqual((await f.audience(draft.id)).at(-1),
    { looked: 0, recipients: 0, skipped: emptyNewsletterSkipped(), state: 'ready', total: 0 })
})

dbTest('a CRM that cannot be reached stops the reading where it was, and says so', async (t) => {
  const f = await newsletterWorld(t)
  const { list, sender } = await ready(f)
  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  const get = f.crm.provider.get
  f.crm.provider.get = async (recordId) => {
    if (recordId === 'r2') throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is down')
    return get(recordId)
  }
  Object.assign(f.world.limits, { budgetMs: 0, read: 1 })
  const audience = `${ROOT}/campaigns/${draft.id}/audience`
  assert.deepEqual((await f.send('POST', audience, {})).json().data.looked, 1)
  const down = await f.send('POST', audience, {})
  assert.equal(down.statusCode, 503); assert.equal(down.json().error.code, 'CRM_UNAVAILABLE')
  // Nobody was counted as unreadable, and what was read stays read.
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(stored.audienceState, 'resolving'); assert.equal(stored.recipientCount, 1)
  assert.deepEqual((stored.audienceProgress as { skipped: unknown }).skipped, emptyNewsletterSkipped())
  // It cannot be sent on half an audience.
  const send = await f.send('POST', `${ROOT}/campaigns/${draft.id}/send`, { language: 'en-GB' })
  assert.equal(send.statusCode, 409); assert.equal(send.json().error.code, 'NEWSLETTER_AUDIENCE_NOT_READY')
})

dbTest('admission refuses a draft that cannot go, and otherwise fixes what is sent and starts the send once', async (t) => {
  const f = await newsletterWorld(t)
  const { list, sender } = await ready(f)
  const blank = await f.create()
  const nothing = await f.send('POST', `${ROOT}/campaigns/${blank.id}/send`, { language: 'en-GB' })
  assert.equal(nothing.statusCode, 409); assert.equal(nothing.json().error.code, 'NEWSLETTER_NOT_READY')
  assert.deepEqual(nothing.json().error.details, { missing: ['recipients', 'sender', 'subject', 'content'] })

  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  const send = `${ROOT}/campaigns/${draft.id}/send`
  const refusal = async (url: string, payload: unknown) => {
    const response = await f.send('POST', url, payload)
    return [response.statusCode, response.json().error.code]
  }
  assert.equal((await f.send('POST', send, { language: 'xx' })).statusCode, 400)
  assert.deepEqual(await refusal(send, { language: 'en-GB' }), [409, 'NEWSLETTER_AUDIENCE_NOT_READY'])
  await f.audience(draft.id)

  // The audience is the reading of whoever sends: a colleague must work it out as themselves.
  f.as(f.seed.responder.id)
  assert.deepEqual(await refusal(send, { language: 'en-GB' }), [409, 'NEWSLETTER_AUDIENCE_NOT_READY'])
  f.as(f.seed.manager.id)
  assert.deepEqual(await refusal(`${ROOT}/campaigns/${draft.id}/schedule`, {
    at: new Date(Date.now() - 60_000).toISOString(), language: 'en-GB',
  }), [400, 'NEWSLETTER_SCHEDULE_IN_PAST'])
  // The list as it stands: once somebody has joined or left, what was read is not the list any more,
  // and asking for the audience again reads it afresh without being told to.
  f.person('r3', 'Late Joiner'); await f.join(list.id, ['r3'])
  assert.deepEqual(await refusal(send, { language: 'en-GB' }), [409, 'NEWSLETTER_AUDIENCE_NOT_READY'])
  assert.equal((await f.audience(draft.id)).at(-1)?.recipients, 3)
  await f.prisma.commsContactListMember.deleteMany({ where: { listId: list.id, providerRecordId: 'r3' } })
  assert.deepEqual(await refusal(send, { language: 'en-GB' }), [409, 'NEWSLETTER_AUDIENCE_NOT_READY'])
  assert.equal((await f.audience(draft.id)).at(-1)?.recipients, 2)
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 2)

  // A mailbox that stopped working since it was chosen cannot send.
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { status: 'needs_reauthorization' } })
  assert.deepEqual(await refusal(send, { language: 'en-GB' }), [409, 'NEWSLETTER_SENDER_UNAVAILABLE'])
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { status: 'active' } })
  // Nobody left on the send.
  await f.prisma.newsletterRecipient.deleteMany({ where: { campaignId: draft.id } })
  assert.deepEqual(await refusal(send, { language: 'en-GB' }), [409, 'NEWSLETTER_NOBODY_TO_SEND_TO'])
  assert.equal((await f.jobs(draft.id, NEWSLETTER_SEND_TOPIC)).length, 0)
  assert.equal((await f.campaign(draft.id)).status, 'draft')

  await f.audience(draft.id, true)
  await f.send('PUT', `${ROOT}/settings`, { postalAddress: 'Acme Coffee, 1 Roast Street, Praha' })
  const before = Date.now()
  const sent = await f.send('POST', send, { language: 'cs' })
  assert.equal(sent.statusCode, 200, sent.body)
  const campaign = NewsletterCampaignSchema.parse(sent.json().data)
  assert.equal(campaign.status, 'sending'); assert.equal(campaign.scheduledFor, null)
  assert.ok(campaign.sentAt && Date.parse(campaign.sentAt) >= before - 1)
  assert.deepEqual(campaign.counts, {
    bounced: 0, clicked: 0, failed: 0, opened: 0, recipients: 2, sent: 0,
    unsubscribedAll: 0, unsubscribedList: 0,
  })
  // What every copy shares is fixed now: the footer, and the table a click names its place in.
  assert.deepEqual(NewsletterSendContextSchema.parse(campaign.sendContext), {
    language: 'cs',
    links: [{ label: 'the menu', url: 'https://acme.test/menu' }, { label: 'Order', url: 'https://acme.test/order' }],
    logoUrl: null,
    pictures: {},
    postalAddress: 'Acme Coffee, 1 Roast Street, Praha',
    teamName: 'Customer service',
  })
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(stored.sentByUserId, f.seed.manager.id)
  const jobs = await f.jobs(draft.id, NEWSLETTER_SEND_TOPIC)
  assert.deepEqual(jobs.map((job) => [job.payload, job.idempotencyKey, job.status]),
    [[{ campaignId: draft.id }, `newsletter-send:${draft.id}`, 'pending']])

  // It is admitted once: a second press, a late edit and a fresh audience are all refused.
  assert.deepEqual(await refusal(send, { language: 'cs' }), [409, 'NEWSLETTER_NOT_DRAFT'])
  assert.deepEqual(await refusal(`${ROOT}/campaigns/${draft.id}/schedule`, { at: future(), language: 'cs' }), [409, 'NEWSLETTER_NOT_DRAFT'])
  assert.deepEqual(await refusal(`${ROOT}/campaigns/${draft.id}/audience`, { restart: true }), [409, 'NEWSLETTER_NOT_DRAFT'])
  assert.deepEqual(await refusal(`${ROOT}/campaigns/${draft.id}/test`, { language: 'cs' }), [409, 'NEWSLETTER_NOT_DRAFT'])
  assert.equal((await f.jobs(draft.id, NEWSLETTER_SEND_TOPIC)).length, 1)
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id, state: 'pending' } }), 2)
  const audit = await f.prisma.auditLog.findMany({ where: { resourceId: draft.id, action: 'comms.newsletter.campaign_sent' } })
  assert.equal(audit.length, 1)
  assert.deepEqual((audit[0]?.metadata as { recipients: number }).recipients, 2)
})

dbTest('a scheduled campaign keeps the audience it was scheduled with, and unscheduling drops both', async (t) => {
  const f = await newsletterWorld(t)
  const { list, sender } = await ready(f)
  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  await f.audience(draft.id)
  const at = future()
  const scheduled = await f.send('POST', `${ROOT}/campaigns/${draft.id}/schedule`, { at, language: 'de' })
  assert.equal(scheduled.statusCode, 200, scheduled.body)
  const campaign = NewsletterCampaignSchema.parse(scheduled.json().data)
  assert.deepEqual([campaign.status, campaign.scheduledFor, campaign.sentAt], ['scheduled', at, null])
  assert.equal(campaign.sendContext?.language, 'de'); assert.equal(campaign.counts?.recipients, 2)
  // Nothing is queued: the worker's sweep starts it when its time comes.
  assert.equal((await f.jobs(draft.id, NEWSLETTER_SEND_TOPIC)).length, 0)
  const scheduledRow = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(scheduledRow.sentByUserId, f.seed.manager.id)
  // Somebody who joins the list now is not on it: the audience was fixed when it was scheduled.
  f.person('r3', 'Late Joiner'); await f.join(list.id, ['r3'])
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 2)
  for (const refused of [
    await f.send('PATCH', `${ROOT}/campaigns/${draft.id}`, { subject: 'Changed' }),
    await f.send('DELETE', `${ROOT}/campaigns/${draft.id}`, { delete: true }),
    await f.send('PUT', `${ROOT}/campaigns/${draft.id}/content`, { baseRevision: 1, content: email() }),
  ]) assert.equal(refused.json().error.code, 'NEWSLETTER_NOT_DRAFT')

  f.as(f.seed.responder.id)
  const undone = await f.send('POST', `${ROOT}/campaigns/${draft.id}/unschedule`, {})
  assert.equal(undone.statusCode, 200, undone.body)
  const back = NewsletterCampaignSchema.parse(undone.json().data)
  assert.deepEqual([back.status, back.scheduledFor, back.sendContext, back.counts], ['draft', null, null, null])
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 0)
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.deepEqual([stored.audienceState, stored.audienceProgress, stored.sentByUserId, stored.recipientCount], ['none', null, null, 0])
  const again = await f.send('POST', `${ROOT}/campaigns/${draft.id}/unschedule`, {})
  assert.equal(again.statusCode, 409); assert.equal(again.json().error.code, 'NEWSLETTER_NOT_SCHEDULED')

  // Whoever sends it next reads the list as it is now.
  assert.equal((await f.audience(draft.id)).at(-1)?.recipients, 3)
  assert.equal((await f.send('POST', `${ROOT}/campaigns/${draft.id}/send`, { language: 'en-GB' })).json().data.status, 'sending')
  const actions = (await f.prisma.auditLog.findMany({ where: { resourceId: draft.id } })).map((row) => row.action)
  for (const action of ['comms.newsletter.campaign_scheduled', 'comms.newsletter.campaign_unscheduled', 'comms.newsletter.campaign_sent']) {
    assert.ok(actions.includes(action as never), action)
  }
})

dbTest('pictures and the logo are copied when a send is admitted, and a sent email names the copies', async (t) => {
  const f = await newsletterWorld(t)
  const { list, sender } = await ready(f)
  const documents = await picturesFolder(f)
  const chosen = await f.send('PUT', `${ROOT}/settings`, {
    picturesFolder: { pageId: documents.folder.id, spaceId: documents.space.id },
  })
  assert.equal(chosen.statusCode, 200, chosen.body)
  const content = email({ logo: true, pictureId: documents.picture.pageId })
  const draft = await f.draft({ content, listId: list.id, senderId: sender.id })
  await f.audience(draft.id)
  f.world.logo = { body: PNG, contentType: 'image/png' }
  const sent = await f.send('POST', `${ROOT}/campaigns/${draft.id}/send`, { language: 'en-GB' })
  assert.equal(sent.statusCode, 200, sent.body)
  const context = NewsletterSendContextSchema.parse(sent.json().data.sendContext)
  const address = context.pictures[documents.picture.pageId]
  assert.ok(address?.startsWith(`${API_ORIGIN}/api/newsletter/assets/`) && context.logoUrl?.startsWith(`${API_ORIGIN}/api/newsletter/assets/`))
  assert.notEqual(address, context.logoUrl)

  // The copy is its own bytes: the file can change or go and the sent email still shows what was sent.
  const assets = await f.prisma.newsletterAsset.findMany({ where: { teamId: f.seed.teamA }, orderBy: { sourceKey: 'asc' } })
  assert.equal(assets.length, 2)
  assert.ok(assets[0]?.sourceKey.startsWith('logo:'))
  assert.equal(assets[1]?.sourceKey, `page:${documents.picture.pageId}:${documents.picture.versionId}`)
  assert.ok(assets.every((asset) => asset.mime === 'image/png' && asset.attachmentId !== documents.picture.attachmentId))
  await f.fileService.delete(documents.picture.attachmentId, f.seed.organizationId,
    { actorId: f.seed.manager.id, organizationId: f.seed.organizationId })
  const served = await f.app.inject({ method: 'GET', url: address.slice(API_ORIGIN.length) })
  assert.equal(served.statusCode, 200)
  assert.equal(served.headers['content-type'], 'image/png'); assert.equal(served.headers['x-content-type-options'], 'nosniff')
  assert.equal(served.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.deepEqual(served.rawPayload.subarray(1, 4).toString(), 'PNG')
  // Only a token this server signed for an asset opens one; a recipient's does not.
  const recipient = await f.prisma.newsletterRecipient.findFirstOrThrow({ where: { campaignId: draft.id } })
  for (const token of ['nonsense', `${address.split('/').at(-1)}x`, f.token(recipient.id)]) {
    const refused = await f.app.inject({ method: 'GET', url: `/api/newsletter/assets/${token}` })
    assert.equal(refused.statusCode, 404); assert.equal(refused.body, '')
  }
})

dbTest('a copy is made once per version of a picture, and a picture the team may not send refuses the send', async (t) => {
  const f = await newsletterWorld(t)
  const { list, sender } = await ready(f)
  const documents = await picturesFolder(f)
  const admit = async (pictureId: string, logo = false) => {
    const draft = await f.draft({ content: email({ logo, pictureId }), listId: list.id, senderId: sender.id })
    await f.audience(draft.id)
    return f.send('POST', `${ROOT}/campaigns/${draft.id}/schedule`, { at: future(), language: 'en-GB' })
  }
  const assetCount = () => f.prisma.newsletterAsset.count({ where: { teamId: f.seed.teamA } })

  // No folder chosen: nothing in Documents is the team's to show the world.
  const unchosen = await admit(documents.picture.pageId)
  assert.equal(unchosen.statusCode, 409); assert.equal(unchosen.json().error.code, 'NEWSLETTER_PICTURE_UNAVAILABLE')
  assert.deepEqual(unchosen.json().error.details, { pictureIds: [documents.picture.pageId] })
  assert.equal(await assetCount(), 0)

  // The folder must be one the person choosing it can open, in this team.
  const settings = `${ROOT}/settings`
  const folder = { pageId: documents.folder.id, spaceId: documents.space.id }
  const privateDocuments = await picturesFolder(f, { visibility: 'private' })
  f.as(f.seed.responder.id)
  for (const refused of [
    await f.send('PUT', settings, { picturesFolder: { pageId: privateDocuments.folder.id, spaceId: privateDocuments.space.id } }),
    await f.send('PUT', settings, { picturesFolder: { pageId: documents.picture.pageId, spaceId: documents.space.id } }),
    await f.send('PUT', settings, { picturesFolder: { pageId: documents.folder.id, spaceId: privateDocuments.space.id } }),
  ]) {
    assert.equal(refused.statusCode, 404, refused.body); assert.equal(refused.json().error.code, 'NEWSLETTER_PICTURES_FOLDER_NOT_FOUND')
  }
  f.as(f.seed.outsider.id)
  assert.equal((await f.send('PUT', settings, { picturesFolder: folder })).json().error.code, 'NEWSLETTER_PICTURES_FOLDER_NOT_FOUND')
  f.as(f.seed.manager.id)
  const chosen = await f.send('PUT', settings, { picturesFolder: folder })
  assert.deepEqual(chosen.json().data.picturesFolder, {
    name: 'Newsletter pictures', pageId: documents.folder.id, path: 'Marketing Documents / Assets', spaceId: documents.space.id,
  })

  assert.equal((await admit(documents.picture.pageId)).statusCode, 200)
  assert.equal(await assetCount(), 1)
  // A second campaign showing the same file shares the copy; a new version of the file is a new one.
  assert.equal((await admit(documents.picture.pageId)).statusCode, 200)
  assert.equal(await assetCount(), 1)
  await documents.picture.replace(PNG)
  assert.equal((await admit(documents.picture.pageId)).statusCode, 200)
  assert.equal(await assetCount(), 2)

  // Only a picture directly in the folder: not a file beside it, not a document, not another page's id.
  const beside = await documents.file('beside.png', 'image/png', PNG, documents.assets.id)
  const notPicture = await documents.file('notes.svg', 'image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))
  for (const pictureId of [beside.pageId, notPicture.pageId, documents.folder.id, '6f0f3f0e-0000-4000-8000-000000000000']) {
    const refused = await admit(pictureId)
    assert.equal(refused.statusCode, 409, refused.body); assert.equal(refused.json().error.code, 'NEWSLETTER_PICTURE_UNAVAILABLE')
    assert.deepEqual(refused.json().error.details, { pictureIds: [pictureId] })
  }
  assert.equal(await assetCount(), 2)

  // A logo a mail app cannot show is left out, and the team's name is written instead.
  f.world.logo = { body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), contentType: 'image/svg+xml' }
  assert.equal((await admit(documents.picture.pageId, true)).json().data.sendContext.logoUrl, null)
  f.world.logo = null
  assert.equal((await admit(documents.picture.pageId, true)).json().data.sendContext.logoUrl, null)
  assert.equal(await assetCount(), 2)
})

dbTest('a test goes to the person asking through the campaign’s mailbox, and is nobody’s delivery', async (t) => {
  const f = await newsletterWorld(t)
  const sender = await f.mailbox('News')
  const blank = await f.create()
  const nothing = await f.send('POST', `${ROOT}/campaigns/${blank.id}/test`, { language: 'en-GB' })
  assert.equal(nothing.statusCode, 409); assert.equal(nothing.json().error.code, 'NEWSLETTER_NOT_READY')
  assert.deepEqual(nothing.json().error.details, { missing: ['sender', 'subject', 'content'] })

  // Nobody is on the other end of a test, so it needs no list.
  const created = await f.create({ start: { content: email(), kind: 'content' } })
  await f.send('PATCH', `${ROOT}/campaigns/${created.id}`, { fromName: 'Acme Coffee', senderConnectionId: sender.id, subject: 'Zkouška' })
  const test = `${ROOT}/campaigns/${created.id}/test`
  const sent = await f.send('POST', test, { language: 'cs' })
  assert.equal(sent.statusCode, 200, sent.body)
  assert.deepEqual(sent.json().data, { sentTo: f.seed.manager.email.toLowerCase() })
  assert.equal(f.delivered.length, 1)
  const [{ connectionId, email: message }] = f.delivered as [typeof f.delivered[number]]
  assert.equal(connectionId, sender.id)
  assert.deepEqual([message.to, message.subject, message.fromName], [[f.seed.manager.email.toLowerCase()], 'Zkouška', 'Acme Coffee'])
  assert.match(message.messageId, /^nl-test-[0-9a-f-]{36}@acme\.test$/)
  // It is the email, with nothing to count and no way out to press: the footer's words, no links behind them.
  assert.ok(message.html?.includes('Říjnové novinky') && message.html.includes('https://acme.test/order'))
  assert.ok(message.html.includes('Odhlásit se z tohoto seznamu'))
  assert.equal(message.html.includes('/api/newsletter/'), false); assert.equal(message.html.includes('/newsletter/unsubscribe/'), false)
  assert.equal(message.listUnsubscribe, undefined)
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: created.id } }), 0)
  assert.equal((await f.campaign(created.id)).status, 'draft')

  // Another team's mailbox is no sender at all; one of this team's that stopped working cannot send.
  const foreign = await f.mailbox('Sales news', { teamId: f.seed.teamB })
  await f.prisma.newsletterCampaign.update({ where: { id: created.id }, data: { senderConnectionId: foreign.id } })
  assert.deepEqual((await f.send('POST', test, { language: 'cs' })).json().error.details, { missing: ['sender'] })
  await f.prisma.newsletterCampaign.update({ where: { id: created.id }, data: { senderConnectionId: sender.id } })
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { status: 'needs_reauthorization' } })
  assert.equal((await f.send('POST', test, { language: 'cs' })).json().error.code, 'NEWSLETTER_SENDER_UNAVAILABLE')
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { status: 'active' } })
  // A mail server that refuses the sign-in, a fault that is not the mailbox's, and a person with no address.
  f.world.deliver = async () => { throw new SmtpError('535 authentication failed', 535, 'auth') }
  const rejected = await f.send('POST', test, { language: 'cs' })
  assert.equal(rejected.statusCode, 409); assert.equal(rejected.json().error.code, 'NEWSLETTER_SENDER_UNAVAILABLE')
  assert.equal((await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: sender.id } })).status, 'needs_reauthorization')
  await f.prisma.mailboxConnection.update({ where: { id: sender.id }, data: { status: 'active' } })
  // A fault in this code is not the mailbox's and is not dressed up as one.
  f.world.deliver = async () => { throw new TypeError('not a mail failure') }
  assert.equal((await f.send('POST', test, { language: 'cs' })).statusCode, 500)
  f.world.deliver = async () => undefined
  await f.prisma.user.update({ where: { id: f.seed.manager.id }, data: { email: `no address ${f.seed.manager.id}` } })
  const nowhere = await f.send('POST', test, { language: 'cs' })
  assert.equal(nowhere.statusCode, 409); assert.equal(nowhere.json().error.code, 'NEWSLETTER_TEST_NO_ADDRESS')
  assert.equal(f.delivered.length, 1)
})

dbTest('newsletter test uses the live actor address when local profile fields are absent', async (t) => {
  let mode: 'live' | 'denied' | 'unavailable' = 'live'
  let f!: NewsletterWorld
  const liveActor: LiveTeamPersonWithName = {
    userId: 'pending-actor', displayName: 'Live UOA actor', email: 'current@example.test',
    avatarImageUrl: null, orgRole: 'member', teamRole: 'member',
  }
  const other: LiveTeamPersonWithName = {
    ...liveActor, userId: 'another-person', email: 'other@example.test',
  }
  f = await newsletterWorld(t, {
    readTeamPeople: async (_prisma, input) => {
      assert.equal(input.userId, f.seed.manager.id)
      assert.equal(input.teamId, f.seed.teamA)
      assert.deepEqual(input.uoaIdentity, UOA_IDENTITY)
      if (mode === 'denied') throw new UoaRosterIdentityError('Team authority was refused')
      if (mode === 'unavailable') throw new UoaRosterUnavailableError('Team authority is unavailable')
      return [{ ...liveActor, userId: f.seed.manager.id }, other]
    },
  })
  f.as(f.seed.manager.id, UOA_IDENTITY)
  await f.prisma.user.update({
    where: { id: f.seed.manager.id }, data: { email: null, displayName: null, avatarUrl: null },
  })
  const sender = await f.mailbox('News')
  const campaign = await f.create({ start: { content: email(), kind: 'content' } })
  await f.send('PATCH', `${ROOT}/campaigns/${campaign.id}`, {
    fromName: 'Acme Coffee', senderConnectionId: sender.id, subject: 'Live address test',
  })

  const sent = await f.send('POST', `${ROOT}/campaigns/${campaign.id}/test`, { language: 'en-GB' })
  assert.equal(sent.statusCode, 200, sent.body)
  assert.deepEqual(sent.json().data, { sentTo: 'current@example.test' })
  assert.deepEqual(f.delivered.map(({ email: message }) => message.to), [['current@example.test']])

  mode = 'denied'
  const denied = await f.send('POST', `${ROOT}/campaigns/${campaign.id}/test`, { language: 'en-GB' })
  assert.equal(denied.statusCode, 403, denied.body)
  assert.equal(f.delivered.length, 1)
  mode = 'unavailable'
  const unavailable = await f.send('POST', `${ROOT}/campaigns/${campaign.id}/test`, { language: 'en-GB' })
  assert.equal(unavailable.statusCode, 503, unavailable.body)
  assert.equal(f.delivered.length, 1)
})

dbTest('a resend goes to the people the original missed: who did not open it, who joined since, or both', async (t) => {
  const f = await newsletterWorld(t)
  for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) f.person(id, `Person ${id}`)
  f.person('r9', 'Hidden then'); f.crm.hidden.add('r9')
  const list = await f.list('Regulars', ['r1', 'r2', 'r3', 'r4', 'r5', 'r9'])
  const sender = await f.mailbox('News')
  const original = await f.draft({ listId: list.id, senderId: sender.id })
  const resend = `${ROOT}/campaigns/${original.id}/resend`
  const early = await f.send('POST', resend, { newPeople: true, subject: 'Again', unopened: true })
  assert.equal(early.statusCode, 409); assert.equal(early.json().error.code, 'NEWSLETTER_NOT_SENT')
  assert.equal((await f.audience(original.id)).at(-1)?.recipients, 5)
  await f.send('POST', `${ROOT}/campaigns/${original.id}/send`, { language: 'en-GB' })
  await f.markSent(original.id, new Date(Date.now() - 3_600_000))

  // What came back: one opened it, one left, one bounced, two never opened it — one of whom has left since.
  const row = (address: string, data: object) => f.prisma.newsletterRecipient.updateMany({
    where: { campaignId: original.id, email: address }, data,
  })
  await row('r1@example.test', { firstOpenedAt: new Date(), lastOpenedAt: new Date(), openCount: 1 })
  await row('r2@example.test', { unsubscribedAt: new Date(), unsubscribeScope: 'list' })
  await row('r3@example.test', { state: 'bounced', bounce: 'hard' })
  await f.prisma.newsletterSuppression.create({ data: {
    organizationId: f.seed.organizationId, teamId: f.seed.teamA, email: 'r5@example.test', kind: 'unsubscribed', scopeKey: 'all',
  } })
  // Who joined since: a new person, one with no address, and a second record of somebody who did not open it.
  f.crm.hidden.delete('r9')
  f.person('r6', 'New Person'); f.person('r7', 'New, no address', []); f.person('r8', 'r4 again', ['r4@example.test'])
  await f.join(list.id, ['r6', 'r7', 'r8'], f.authority.id, new Date())

  const report = NewsletterCampaignReportSchema.parse((await f.get(`${ROOT}/campaigns/${original.id}/report`)).json().data)
  // Counted from the rows, without the CRM: r4 and r5 did not open it; r6, r7 and r8 joined since.
  assert.deepEqual(report.resendAudience, { newPeople: 3, unopened: 2 })

  const make = async (choice: { newPeople: boolean; unopened: boolean }) => {
    const response = await f.send('POST', resend, { ...choice, subject: 'In case you missed it' })
    assert.equal(response.statusCode, 201, response.body)
    return NewsletterCampaignSchema.parse(response.json().data)
  }
  const both = await make({ newPeople: true, unopened: true })
  assert.deepEqual(both.resend, { newPeople: true, of: original.id, unopened: true })
  assert.deepEqual([both.status, both.name, both.subject, both.listId, both.sender?.connectionId, both.fromName],
    ['draft', original.name, 'In case you missed it', list.id, sender.id, 'Acme Coffee'])
  assert.deepEqual(both.content, original.content)
  // A resend goes to its original's list.
  const moved = await f.send('PATCH', `${ROOT}/campaigns/${both.id}`, { listId: (await f.list('Other', [])).id })
  assert.equal(moved.statusCode, 400); assert.equal(moved.json().error.code, 'VALIDATION_ERROR')

  // The unopened are copied from the original's rows, a step at a time; only who joined since is read from the CRM.
  Object.assign(f.world.limits, { budgetMs: 0, copy: 1, read: 2 })
  f.crm.calls.length = 0
  const answers = await f.audience(both.id)
  assert.deepEqual(answers.map((answer) => [answer.state, answer.looked]), [
    ['resolving', 1], ['resolving', 2], ['resolving', 4], ['resolving', 5], ['ready', 5],
  ])
  // After both of the unopened were looked at, one is on the send and one was skipped.
  assert.deepEqual(answers.slice(1).map((answer) => answer.recipients), [1, 2, 2, 2])
  assert.deepEqual(answers.at(-1), {
    looked: 5, recipients: 2, state: 'ready', total: 5,
    skipped: { bounced: 0, duplicate: 1, noEmail: 1, unreadable: 0, unsubscribed: 1 },
  })
  const recipients = async (campaignId: string) => (await f.prisma.newsletterRecipient.findMany({
    where: { campaignId }, orderBy: { email: 'asc' },
  })).map((entry) => [entry.email, entry.providerRecordId, entry.state])
  assert.deepEqual(await recipients(both.id), [['r4@example.test', 'r4', 'pending'], ['r6@example.test', 'r6', 'pending']])
  assert.deepEqual(f.crm.calls.filter((call) => call.method === 'get').map((call) => call.args).sort(), ['r6', 'r7', 'r8'])

  Object.assign(f.world.limits, { budgetMs: 5_000, copy: 500, read: 24 })
  f.crm.calls.length = 0
  const unopened = await make({ newPeople: false, unopened: true })
  assert.deepEqual((await f.audience(unopened.id)).at(-1), {
    looked: 2, recipients: 1, state: 'ready', total: 2,
    skipped: { bounced: 0, duplicate: 0, noEmail: 0, unreadable: 0, unsubscribed: 1 },
  })
  assert.deepEqual(await recipients(unopened.id), [['r4@example.test', 'r4', 'pending']])
  assert.equal(f.crm.calls.length, 0)

  // Somebody on the list before the send who was not sent it did not join since: r9 is not "new".
  const joined = await make({ newPeople: true, unopened: false })
  assert.deepEqual((await f.audience(joined.id)).at(-1), {
    looked: 3, recipients: 2, state: 'ready', total: 3,
    skipped: { bounced: 0, duplicate: 0, noEmail: 1, unreadable: 0, unsubscribed: 0 },
  })
  assert.deepEqual(await recipients(joined.id), [['r4@example.test', 'r8', 'pending'], ['r6@example.test', 'r6', 'pending']])

  // It is a campaign like any other from here: sent by a person, with its own context and job.
  const sent = await f.send('POST', `${ROOT}/campaigns/${both.id}/send`, { language: 'en-GB' })
  assert.equal(sent.statusCode, 200, sent.body); assert.equal(sent.json().data.counts.recipients, 2)
  assert.equal((await f.jobs(both.id, NEWSLETTER_SEND_TOPIC)).length, 1)
  // The original is untouched by any of it.
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: original.id } }), 5)
})

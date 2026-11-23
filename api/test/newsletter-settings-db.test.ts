import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_ACTIVITY_EVENT,
  NEWSLETTER_EMPTY_BRAND,
  NewsletterAgentsResponseSchema,
  NewsletterRecordStandingSchema,
  NewsletterSendersResponseSchema,
  NewsletterSettingsSchema,
} from '@nessie/schemas'

import { newsletterWorld, picturesFolder, PNG, ROOT, sentCampaign, type NewsletterWorld } from './newsletter-fixture.js'

/**
 * What a team's newsletters share, and what its pickers offer
 * (docs/standards/newsletter.md → "Sending", "Follow-up", "Leaving, and
 * coming back") against real Postgres: the settings, who may be put in charge
 * of following up, which mailboxes a person may send through, what the
 * newsletters know about one CRM record, and lifting a row of the skip list.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const settings = async (f: NewsletterWorld) =>
  NewsletterSettingsSchema.parse((await f.get(`${ROOT}/settings`)).json().data)

dbTest('settings are the team’s: the footer’s address and who follows up, by default and by list', async (t) => {
  const f = await newsletterWorld(t)
  const blank = {
    brand: NEWSLETTER_EMPTY_BRAND, challenge: null, followUp: { byList: {}, defaultAgentId: null },
    picturesFolder: null, postalAddress: '',
  }
  assert.deepEqual(await settings(f), blank)

  const juno = await f.agent('Juno'); const mira = await f.agent('Mira')
  const list = await f.list('Regulars', [])
  const saved = await f.send('PUT', `${ROOT}/settings`, { defaultAgentId: juno.id, postalAddress: '  Acme Coffee, Praha 1 ' })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.deepEqual(NewsletterSettingsSchema.parse(saved.json().data),
    { ...blank, followUp: { byList: {}, defaultAgentId: juno.id }, postalAddress: 'Acme Coffee, Praha 1' })

  const forList = await f.send('PUT', `${ROOT}/settings/list-agents/${list.id}`, { agentId: mira.id })
  assert.equal(forList.statusCode, 200, forList.body)
  // Choosing an agent is its whole setup: each now holds the trigger that wakes it, installed by whoever chose it.
  const triggers = await f.prisma.agentTrigger.findMany({
    where: { agentId: { in: [juno.id, mira.id] }, eventName: NEWSLETTER_ACTIVITY_EVENT },
    select: { agentId: true, config: true, enabled: true },
  })
  assert.deepEqual(triggers.map((row) => [row.agentId, row.enabled]).sort(), [[juno.id, true], [mira.id, true]].sort())
  for (const row of triggers) {
    assert.equal((row.config as { installedByUserId?: string }).installedByUserId, f.seed.manager.id)
  }
  assert.deepEqual(forList.json().data.followUp, { byList: { [list.id]: mira.id }, defaultAgentId: juno.id })
  // A colleague changes one thing; the rest stays as it was, the agent they did not choose included.
  f.as(f.seed.responder.id)
  assert.equal((await f.send('PUT', `${ROOT}/settings`, { postalAddress: 'Acme Coffee, Brno' })).json().data.followUp.defaultAgentId, juno.id)
  f.as(f.seed.manager.id)
  await f.send('PUT', `${ROOT}/settings/list-agents/${list.id}`, { agentId: juno.id })
  assert.deepEqual((await settings(f)).followUp.byList, { [list.id]: juno.id })
  // Nobody for the list returns it to the default; nobody by default is nobody.
  assert.deepEqual((await f.send('PUT', `${ROOT}/settings/list-agents/${list.id}`, { agentId: null })).json().data.followUp.byList, {})
  assert.equal((await f.send('PUT', `${ROOT}/settings`, { defaultAgentId: null })).json().data.followUp.defaultAgentId, null)

  for (const [url, payload, status] of [
    [`${ROOT}/settings`, {}, 400],
    [`${ROOT}/settings`, { postalAddress: 'x'.repeat(501) }, 400],
    [`${ROOT}/settings`, { teamName: 'Acme' }, 400],
    [`${ROOT}/settings/list-agents/${list.id}`, {}, 400],
    [`${ROOT}/settings/list-agents/not-a-list`, { agentId: null }, 400],
  ] as const) assert.equal((await f.send('PUT', url, payload)).statusCode, status, url)

  // Another team has its own settings and cannot name this team's lists.
  f.as(f.seed.outsider.id)
  assert.deepEqual(await settings(f), blank)
  const foreign = await f.send('PUT', `${ROOT}/settings/list-agents/${list.id}`, { agentId: null })
  assert.equal(foreign.statusCode, 404); assert.equal(foreign.json().error.code, 'NEWSLETTER_LIST_NOT_FOUND')
  assert.equal((await f.send('PUT', `${ROOT}/settings`, { postalAddress: 'Theirs' })).statusCode, 200)
  f.as(f.seed.manager.id)
  assert.equal((await settings(f)).postalAddress, 'Acme Coffee, Brno')

  const audit = await f.prisma.auditLog.findMany({
    where: { action: 'comms.newsletter.settings_updated', resourceId: f.seed.teamA }, select: { metadata: true },
  })
  assert.equal(audit.length, 6)
  // Which settings changed, never the words: a postal address is the team's own.
  assert.ok(!JSON.stringify(audit).includes('Praha'))
})

dbTest('the brand is the team’s: its industry, its own pictures from its pictures folder, and its pages', async (t) => {
  const f = await newsletterWorld(t)
  const documents = await picturesFolder(f)
  const second = await documents.file('shop.png', 'image/png', PNG)
  const put = (payload: unknown) => f.send('PUT', `${ROOT}/settings`, payload)

  // Before a folder is chosen, no picture is the team's to name.
  const early = await put({ brand: { ownPictures: { 'hero-1': documents.picture.pageId } } })
  assert.equal(early.statusCode, 409, early.body); assert.equal(early.json().error.code, 'NEWSLETTER_PICTURE_UNAVAILABLE')
  assert.deepEqual(early.json().error.details, { pictureIds: [documents.picture.pageId] })
  // The folder and the pictures in it are one write: the pictures are checked against the folder it leaves.
  const saved = await put({
    picturesFolder: { pageId: documents.folder.id, spaceId: documents.space.id },
    brand: {
      industry: 'food',
      ownPictures: { 'hero-1': documents.picture.pageId, 'item-2': second.pageId },
      socialLinks: [{ network: 'instagram', url: 'https://instagram.com/acme' }, { network: 'x', url: '' }],
    },
  })
  assert.equal(saved.statusCode, 200, saved.body)
  const brand = {
    industry: 'food', ownPictures: { 'hero-1': documents.picture.pageId, 'item-2': second.pageId },
    socialLinks: [{ network: 'instagram', url: 'https://instagram.com/acme' }],
  }
  assert.deepEqual(NewsletterSettingsSchema.parse(saved.json().data).brand, brand)

  // Each part named is replaced whole; the parts not named stay.
  assert.deepEqual((await put({ brand: { industry: null } })).json().data.brand, { ...brand, industry: null })
  assert.deepEqual((await put({ brand: { industry: 'travel', socialLinks: [] } })).json().data.brand,
    { ...brand, industry: 'travel', socialLinks: [] })
  for (const [payload, status, code] of [
    [{ brand: { ownPictures: { 'hero-1': '6f0f3f0e-0000-4000-8000-000000000002' } } }, 409, 'NEWSLETTER_PICTURE_UNAVAILABLE'],
    [{ brand: { ownPictures: { 'hero-1': documents.folder.id } } }, 409, 'NEWSLETTER_PICTURE_UNAVAILABLE'],
    [{ brand: { industry: 'space' } }, 400, 'VALIDATION_ERROR'],
    [{ brand: { ownPictures: { 'hero-9': documents.picture.pageId } } }, 400, 'VALIDATION_ERROR'],
    [{ brand: { socialLinks: [{ network: 'x', url: 'javascript:alert(1)' }] } }, 400, 'VALIDATION_ERROR'],
    [{ brand: { colour: '#ffffff' } }, 400, 'VALIDATION_ERROR'],
  ] as const) {
    const refused = await put(payload)
    assert.deepEqual([refused.statusCode, refused.json().error.code], [status, code], JSON.stringify(payload))
  }
  assert.deepEqual((await settings(f)).brand.ownPictures, brand.ownPictures, 'a refused write changes nothing')

  // A picture that has left the folder since is left out of what is read; the rest of the brand stays.
  await f.prisma.knowledgePage.update({ where: { id: second.pageId }, data: { deletedAt: new Date() } })
  assert.deepEqual((await settings(f)).brand, { industry: 'travel', ownPictures: { 'hero-1': documents.picture.pageId }, socialLinks: [] })
  // Another team has its own brand, and cannot name this team's pictures.
  f.as(f.seed.outsider.id)
  assert.deepEqual((await settings(f)).brand, NEWSLETTER_EMPTY_BRAND)
  assert.equal((await put({ brand: { ownPictures: { 'hero-1': documents.picture.pageId } } })).statusCode, 409)
  f.as(f.seed.manager.id)
  const audit = await f.prisma.auditLog.findMany({
    where: { action: 'comms.newsletter.settings_updated', resourceId: f.seed.teamA }, select: { metadata: true },
  })
  assert.ok(audit.some((row) => JSON.stringify(row.metadata).includes('"brand"')))
  assert.ok(!JSON.stringify(audit).includes('instagram.com'), 'which settings changed, never what they say')
})

dbTest('an agent follows up only when the Clients channel picker would offer it', async (t) => {
  const f = await newsletterWorld(t)
  const list = await f.list('Regulars', [])
  const juno = await f.agent('Juno'); const anna = await f.agent('Anna')
  const refused = {
    archived: await f.agent('Old Juno', { deletedAt: new Date() }),
    assistant: await f.agent('Personal Assistant', {
      agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user', ownerUserId: null, surfacePolicy: 'dm_only',
      systemManaged: true,
    }),
    external: await f.agent('Paired tool', { executionMode: 'external_mcp' }),
    foreign: await f.agent('Sales bot', { ownerUserId: f.seed.outsider.id, teamId: f.seed.teamB }),
    private: await f.agent('Mine alone', { visibility: 'private' }),
    system: await f.agent('Agent Designer', { ownerUserId: null, systemManaged: true }),
    // A team agent this person neither owns nor has seen working in a room is not one they may name.
    unseen: await f.agent('Unseen', { ownerUserId: f.seed.responder.id }),
  }
  const offered = NewsletterAgentsResponseSchema.parse((await f.get(`${ROOT}/agents`)).json().data).agents
  assert.deepEqual(offered, [
    { id: anna.id, name: 'Anna', visibility: 'team' }, { id: juno.id, name: 'Juno', visibility: 'team' },
  ])
  const campaign = await f.create()
  for (const [name, agent] of Object.entries(refused)) {
    for (const response of [
      await f.send('PUT', `${ROOT}/settings`, { defaultAgentId: agent.id }),
      await f.send('PUT', `${ROOT}/settings/list-agents/${list.id}`, { agentId: agent.id }),
      await f.send('PATCH', `${ROOT}/campaigns/${campaign.id}`, { agentId: agent.id }),
    ]) {
      assert.equal(response.statusCode, 409, `${name}: ${response.body}`)
      assert.equal(response.json().error.code, 'NEWSLETTER_AGENT_NOT_ALLOWED')
    }
  }
  assert.deepEqual((await settings(f)).followUp, { byList: {}, defaultAgentId: null })
  // The other team is offered its own agents, and none of this one's.
  f.as(f.seed.outsider.id)
  assert.deepEqual(NewsletterAgentsResponseSchema.parse((await f.get(`${ROOT}/agents`)).json().data).agents,
    [{ id: refused.foreign.id, name: 'Sales bot', visibility: 'team' }])
  assert.equal((await f.send('PUT', `${ROOT}/settings`, { defaultAgentId: juno.id })).json().error.code, 'NEWSLETTER_AGENT_NOT_ALLOWED')
})

dbTest('a mailbox is offered to whoever may send mail from it today', async (t) => {
  const f = await newsletterWorld(t)
  const senders = async () =>
    NewsletterSendersResponseSchema.parse((await f.get(`${ROOT}/senders`)).json().data).senders.map((row) => row.label)
  const news = await f.mailbox('News')
  await f.mailbox('Broken', { status: 'needs_reauthorization' })
  await f.mailbox('Sales news', { teamId: f.seed.teamB })
  await f.prisma.mailboxConnection.create({ data: {
    organizationId: f.seed.organizationId, ownerUserId: f.seed.manager.id, label: 'My own', address: 'me@acme.test',
    imapHost: 'imap.acme.test', imapPort: 993, smtpHost: 'smtp.acme.test', smtpPort: 587, username: 'me',
  } })
  // The team's working mailboxes: not a broken one, not a person's own, not another team's.
  assert.deepEqual(await senders(), ['News'])
  assert.deepEqual(NewsletterSendersResponseSchema.parse((await f.get(`${ROOT}/senders`)).json().data).senders,
    [{ address: news.address, connectionId: news.id, label: 'News' }])
  f.as(f.seed.responder.id)
  assert.deepEqual(await senders(), ['News'])
  f.as(f.seed.outsider.id)
  assert.deepEqual(await senders(), ['Sales news'])

  // Enrolled as a Clients channel, a mailbox answers to that channel's grants and its switch for sending.
  const support = await f.mailbox('Support')
  const endpoint = f.seed.endpoints.mail.id
  await f.prisma.commsEndpoint.update({ where: { id: endpoint }, data: { mailboxConnectionId: support.id, status: 'read_only' } })
  f.as(f.seed.manager.id)
  assert.deepEqual(await senders(), ['News'])
  await f.prisma.commsEndpoint.update({ where: { id: endpoint }, data: { status: 'active' } })
  assert.deepEqual(await senders(), ['News', 'Support'])
  f.as(f.seed.responder.id)
  assert.deepEqual(await senders(), ['News', 'Support'])
  await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: endpoint, userId: f.seed.responder.id } })
  assert.deepEqual(await senders(), ['News'])
  // What the picker does not offer, a campaign cannot name.
  const campaign = await f.create()
  const named = await f.send('PATCH', `${ROOT}/campaigns/${campaign.id}`, { senderConnectionId: support.id })
  assert.equal(named.statusCode, 409); assert.equal(named.json().error.code, 'NEWSLETTER_SENDER_UNAVAILABLE')
  f.as(f.seed.manager.id)
  assert.equal((await f.send('PATCH', `${ROOT}/campaigns/${campaign.id}`, { senderConnectionId: support.id })).statusCode, 200)

  // Somebody who is no longer in the team is offered nothing, and has no team to read.
  await f.prisma.teamMember.deleteMany({ where: { teamId: f.seed.teamA, userId: f.seed.responder.id } })
  f.as(f.seed.responder.id)
  assert.deepEqual(await senders(), [])
  assert.equal((await f.get(`${ROOT}/settings`)).statusCode, 404)
  assert.equal((await f.get(`${ROOT}/campaigns/${campaign.id}`)).statusCode, 404)
  assert.deepEqual((await f.get(`${ROOT}/campaigns`)).json().data, { campaigns: [] })
})

dbTest('a record’s standing is its last campaigns and why newsletters skip its address; a row can be lifted', async (t) => {
  const f = await newsletterWorld(t)
  f.person('r1', 'Jana Nováková')
  const standing = async (recordId: string) => {
    const response = await f.get(`${ROOT}/records/${encodeURIComponent(recordId)}`)
    assert.equal(response.statusCode, 200, response.body)
    return NewsletterRecordStandingSchema.parse(response.json().data)
  }
  /** What the newsletters themselves know; consent is the CRM's, and has its own suite. */
  const history = async (recordId: string) => {
    const { recent, skipped } = await standing(recordId)
    return { recent, skipped }
  }
  assert.deepEqual((await standing('r1')).consent, { at: null, source: null, state: 'not_confirmed' })
  assert.deepEqual(await history('r1'), { recent: [], skipped: [] })

  const older = await sentCampaign(f, ['r1', 'r2'], { sentAt: new Date(Date.now() - 48 * 3_600_000) })
  const newer = await sentCampaign(f, ['r1'], { sentAt: new Date(Date.now() - 3_600_000) })
  const draft = await f.draft({ listId: newer.list.id, senderId: newer.sender.id, name: 'Not sent yet' })
  await f.audience(draft.id)
  // What Jana did: opened the older one and left its list; the newer one bounced for good.
  await f.app.inject({ method: 'GET', url: `/api/newsletter/o/${f.token(older.recipient('r1').id)}.gif` })
  await f.app.inject({
    method: 'POST', url: `/api/newsletter/unsubscribe/${f.token(older.recipient('r1').id)}`,
    payload: { reason: 'tooMany', scope: 'list' },
  })
  await f.prisma.newsletterRecipient.update({ where: { id: newer.recipient('r1').id }, data: { state: 'bounced', bounce: 'hard' } })
  // The sender writes a bounce by address alone.
  const bounce = await f.prisma.newsletterSuppression.create({ data: {
    organizationId: f.seed.organizationId, teamId: f.seed.teamA, email: 'r1@example.test', kind: 'bounced', scopeKey: 'all',
    reason: '550 5.1.1 no such user', campaignId: newer.id,
  } })

  const jana = await standing('r1')
  // Newest first, and only what was sent: a draft she is on the audience of is not something she got.
  assert.deepEqual(jana.recent.map((row) => [row.campaignId, row.name, row.outcome]), [
    [newer.id, 'October news', 'bounced'], [older.id, 'October news', 'unsubscribed'],
  ])
  assert.ok(jana.recent.every((row) => row.sentAt !== null))
  assert.deepEqual(jana.skipped.map((row) => [row.kind, row.email, row.list, row.reason]).sort(), [
    // A mail server's words are not a reason a person gave.
    ['bounced', 'r1@example.test', null, null],
    ['unsubscribed', 'r1@example.test', { id: older.list.id, name: older.list.name }, 'tooMany'],
  ].sort())
  // Somebody else's record is somebody else's standing.
  assert.deepEqual((await standing('r2')).recent.map((row) => row.campaignId), [older.id])
  assert.deepEqual((await standing('r2')).skipped, [])
  assert.deepEqual(await history('never-sent-anything'), { recent: [], skipped: [] })

  // Another team's CRM has its own records: the same id there is not this person.
  f.as(f.seed.outsider.id)
  assert.deepEqual(await history('r1'), { recent: [], skipped: [] })
  const foreign = await f.send('DELETE', `${ROOT}/suppressions/${bounce.id}`, { delete: true })
  assert.equal(foreign.statusCode, 404); assert.equal(foreign.json().error.code, 'NOT_FOUND')

  // Lifting the bounce lets the next campaign reach her address again; the unsubscribe is hers and stays.
  f.as(f.seed.manager.id)
  const next = await f.draft({ listId: newer.list.id, senderId: newer.sender.id, name: 'November news' })
  assert.deepEqual((await f.audience(next.id)).at(-1)?.skipped.bounced, 1)
  assert.equal((await f.send('DELETE', `${ROOT}/suppressions/${bounce.id}`)).statusCode, 415)
  assert.equal((await f.send('DELETE', `${ROOT}/suppressions/${bounce.id}`, { delete: true })).statusCode, 204)
  assert.equal((await f.send('DELETE', `${ROOT}/suppressions/${bounce.id}`, { delete: true })).statusCode, 404)
  assert.deepEqual((await standing('r1')).skipped.map((row) => row.kind), ['unsubscribed'])
  assert.deepEqual((await f.audience(next.id, true)).at(-1), {
    looked: 1, recipients: 1,
    skipped: { bounced: 0, declined: 0, duplicate: 0, noEmail: 0, notConfirmed: 0, unreadable: 0, unsubscribed: 0 },
    state: 'ready', total: 1,
  })
  const audit = await f.prisma.auditLog.findMany({ where: { action: 'comms.newsletter.suppression_removed', resourceId: bounce.id } })
  assert.equal(audit.length, 1)

  // A team with no CRM has nobody to stand anywhere: an empty answer, not a refusal.
  await f.prisma.commsCrmAuthority.delete({ where: { id: f.authority.id } })
  assert.deepEqual(await history('r1'), { recent: [], skipped: [] })
})

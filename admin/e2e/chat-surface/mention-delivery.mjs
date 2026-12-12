import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { AGENT_CARD_CATALOG_ID, chatCatalogPaths } from '@nessie/schemas'
import { openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import { call } from '../navigation/lib/seed.mjs'

const post = (token, path, body) => call(path, { token, method: 'POST', body })
const history = threadId => `/api/v1/messaging/threads/${threadId}/messages`
const roomPath = room => '/api/v1/messaging/channels/' + room.id
const isPost = path => response => response.request().method() === 'POST' && new URL(response.url()).pathname === path
const action = (card, key) => card.getByTestId('agent-card-choice-option-audience-' + key)
const labels = { direct: 'Post and send a direct message', invite: 'Add to channel and post', channel: 'Post in channel only' }

async function createPerson(token, displayName, initialChannelId) {
  const login = { email: randomUUID() + '@example.test', password: randomUUID() }
  const user = await post(token, '/api/v1/identity/users', { ...login, displayName, role: 'member', channelIds: [initialChannelId] })
  const session = await post(null, '/api/auth/session', login)
  return { id: user.id, displayName, token: session.token }
}

async function typeDraft(form, text, people) {
  const editor = form.getByRole('textbox')
  await editor.click()
  await editor.pressSequentially(text)
  for (const person of people) {
    // A space ends the picker query. Pick the full name after typing its first word.
    await editor.pressSequentially(' @' + person.displayName.split(' ')[0])
    await form.getByRole('button').filter({ hasText: person.displayName }).click()
    await editor.locator(`[data-mention-type="user"][data-mention-id="${person.id}"]`).waitFor()
    await editor.press('End')
  }
  return (await editor.textContent()).trim()
}

async function ask(page, form, room, outsider) {
  const [audience] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === roomPath(room) + '/mention-audience'),
    form.getByRole('button', { name: 'Send message', exact: true }).click(),
  ])
  assert.equal(audience.status(), 200)
  const result = (await audience.json()).data
  assert.deepEqual(result.outsiderUserIds, [outsider.id])
  assert.equal(result.viewerCanAddMembers, true)
  const card = page.getByRole('dialog').getByTestId('agent-card')
  await card.getByTestId('agent-card-choice-audience').waitFor()
  assert.equal(await card.getAttribute('data-theme'), 'daylight')
  for (const [key, label] of Object.entries(labels)) {
    await action(card, key).getByText(label, { exact: true }).waitFor()
  }
  return card
}

async function members(room, token) {
  return (await call(roomPath(room) + '/members', { token })).map(member => member.userId)
}

async function dmsWith(person, senderId) {
  return (await call('/api/v1/messaging/channels', { token: person.token })).filter(room => room.type === 'dm' && room.dmUserId === senderId)
}

async function publicChoices(page, room, token, senderId, invited, reader) {
  const path = history(room.defaultThreadId)
  await page.goto(ADMIN_URL + '/channels/' + room.id, { waitUntil: 'domcontentloaded' })
  const form = page.locator('form.admin-compose:visible')
  const draft = await typeDraft(form, 'Pick up the new proofs', [invited])
  const card = await ask(page, form, room, invited)
  await page.keyboard.press('Escape')
  await card.waitFor({ state: 'hidden' })
  assert.equal((await form.getByRole('textbox').textContent()).trim(), draft)
  assert.ok(!(await call(path, { token })).some(message => message.content === draft))
  assert.ok(!(await members(room, token)).includes(invited.id))
  assert.equal((await dmsWith(invited, senderId)).length, 0)

  await ask(page, form, room, invited)
  const [only] = await Promise.all([page.waitForResponse(isPost(path)), action(card, 'channel').click()])
  assert.ok(only.ok())
  const channelMessage = (await only.json()).data.message
  assert.equal(channelMessage.content, draft)
  await card.waitFor({ state: 'hidden' })
  assert.ok(!(await members(room, token)).includes(invited.id))
  assert.equal((await dmsWith(invited, senderId)).length, 0)
  assert.ok(!(await call('/api/v1/messaging/alerts', { token: invited.token })).some(alert => alert.messageId === channelMessage.id))

  // A public-room reader can ask about the audience, but cannot add its members.
  const audience = await call(roomPath(room) + '/mention-audience?userIds=' + invited.id, { token: reader.token })
  assert.deepEqual(audience.outsiderUserIds, [invited.id])
  assert.equal(audience.viewerCanAddMembers, false)
  await assert.rejects(post(reader.token, roomPath(room) + '/members', { userId: invited.id }), /403.*CHANNEL_FORBIDDEN/)

  await form.getByRole('textbox').filter({ hasText: /^$/ }).waitFor()
  const invitation = await typeDraft(form, 'Join our print review', [invited])
  await ask(page, form, room, invited)
  const [added, sent] = await Promise.all([page.waitForResponse(isPost(roomPath(room) + '/members')),
    page.waitForResponse(isPost(path)), action(card, 'invite').click()])
  assert.ok(added.ok() && sent.ok())
  assert.equal(added.request().postDataJSON().userId, invited.id)
  const invitedMessage = (await sent.json()).data.message
  assert.ok((await members(room, invited.token)).includes(invited.id))
  assert.equal((await call(path + '/' + invitedMessage.id, { token: invited.token })).message.content, invitation)
  assert.equal((await dmsWith(invited, senderId)).length, 0)
}

async function directReply(page, room, token, senderId, member, recipient) {
  const path = history(room.defaultThreadId)
  await post(token, roomPath(room) + '/members', { userId: member.id })
  const { message: root } = await post(token, path, { content: 'Internal print budget discussion' })
  await page.goto(ADMIN_URL + '/channels/' + room.id, { waitUntil: 'domcontentloaded' })
  const row = page.locator(`article[data-message-id="${root.id}"]`)
  await row.hover()
  await row.getByRole('button', { name: 'Reply in thread', exact: true }).click()
  const form = page.locator('aside').filter({ has: page.getByTestId('thread-panel-replies') }).locator('form.admin-compose')
  const text = await typeDraft(form, 'Collect the printed copies', [member, recipient])
  await form.getByTestId('composer-file-input').setInputFiles({
    name: 'internal-budget.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic cost estimate'),
  })
  await form.getByTestId('composer-attachment-chip').getByText('internal-budget.txt').waitFor()
  const card = await ask(page, form, room, recipient)

  // Lose only the acknowledgement of the committed DM. Retrying goes through
  // the person's normal reply composer and the API's real idempotency keys.
  let firstDm
  await page.route(/\/api\/v1\/messaging\/threads\/[^/]+\/messages$/, async route => {
    const req = route.request()
    if (firstDm || req.method() !== 'POST' || new URL(req.url()).pathname === path) return route.continue()
    const response = await route.fetch()
    firstDm = { status: response.status(), body: req.postDataJSON(), receipt: await response.json() }
    await route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Acknowledgement unavailable' } } })
  })
  const [source] = await Promise.all([page.waitForResponse(isPost(path)), action(card, 'direct').click()])
  assert.ok(source.ok())
  const sourceBody = source.request().postDataJSON()
  assert.equal(sourceBody.rootMessageId, root.id)
  assert.equal(sourceBody.attachmentIds.length, 1)
  assert.deepEqual(sourceBody.channelMentionUserIds, [member.id])
  const retry = form.getByRole('button', { name: 'Retry sending this message' })
  await retry.waitFor()
  assert.ok(firstDm && firstDm.status >= 200 && firstDm.status < 300)
  assert.deepEqual(Object.keys(firstDm.body).sort(), ['clientMessageId', 'content', 'directTextRecipientId'])
  assert.equal(firstDm.body.directTextRecipientId, recipient.id)
  assert.equal(firstDm.body.content, text)
  assert.ok(firstDm.body.clientMessageId && firstDm.body.clientMessageId !== sourceBody.clientMessageId)
  const [dm] = await dmsWith(recipient, senderId)
  assert.ok(dm, 'recipient has a direct conversation with the sender')
  const dmPath = history(dm.defaultThreadId)
  const [replayed] = await Promise.all([page.waitForResponse(isPost(dmPath)), retry.click()])
  assert.ok(replayed.ok())
  assert.deepEqual(replayed.request().postDataJSON(), firstDm.body)
  assert.equal((await replayed.json()).data.message.id, firstDm.receipt.data.message.id)
  await form.getByRole('textbox').filter({ hasText: /^$/ }).waitFor()
  const copies = (await call(dmPath, { token: recipient.token })).filter(message => message.content === text)
  assert.equal(copies.length, 1)
  assert.equal(copies[0].attachmentCount, 0)
  assert.equal(copies[0].rootMessageId, undefined)
  const replies = (await call(path + '?rootMessageId=' + root.id, { token: member.token })).filter(m => m.content === text)
  assert.equal(replies.length, 1)
  assert.equal(replies[0].attachmentCount, 1)
  assert.ok(!(await members(room, token)).includes(recipient.id))
  await assert.rejects(call(path + '/' + root.id, { token: recipient.token }), /404.*THREAD_NOT_FOUND/)
  assert.equal((await dmsWith(member, senderId)).length, 0, 'the mentioned room member received no direct copy')
  return dm.defaultThreadId
}

async function openTeammateMentions(browser, token, room) {
  const alex = await createPerson(token, 'Alex Example', room.id)
  const matej = await createPerson(token, 'Matěj Machač', room.id)
  const duplicate = await createPerson(token, 'Alex Example', room.id)
  const { message: row } = await post(token, history(room.defaultThreadId), {
    content: 'Hi @Alex Example and @Matěj Machač. Email alex@example.test, code `@Alex Example`, '
      + '[**@Matěj Machač**](https://example.test), and @Unknown Person.',
    channelMentionUserIds: [alex.id, matej.id],
  })
  const { message: ambiguous } = await post(token, history(room.defaultThreadId), {
    content: 'A plain mention of @Alex Example', channelMentionUserIds: [],
  })
  const expected = [
    ['desktop', 'daylight', alex, duplicate],
    ['phone', 'midnight', matej, duplicate],
  ]
  for (const [viewport, theme, person, wrong] of expected) {
    const context = await openViewportContext(browser, { name: viewport, token })
    try {
      const { page } = await context.newPage()
      await page.route(url => url.pathname === '/api/auth/me', async route => {
        if (route.request().method() !== 'GET') return route.continue()
        const response = await route.fetch()
        const json = await response.json()
        json.data.user.preferences = { ...json.data.user.preferences, theme }
        await route.fulfill({ response, json })
      })
      await page.goto(ADMIN_URL + '/channels/' + room.id, { waitUntil: 'domcontentloaded' })
      await page.locator(`html[data-theme="${theme}"]`).waitFor()
      const message = page.locator(`article[data-message-id="${row.id}"]`)
      const target = message.getByRole('button', { name: '@' + person.displayName, exact: true })
      await target.waitFor()
      assert.equal(await message.locator('button.mention-tag').count(), 2)
      const existingLink = message.getByRole('link', { name: '@Matěj Machač', exact: true })
      assert.equal(await existingLink.getAttribute('href'), 'https://example.test')
      assert.equal(await existingLink.locator('button').count(), 0)
      const plain = page.locator(`article[data-message-id="${ambiguous.id}"]`)
      await plain.getByText('A plain mention of @Alex Example', { exact: true }).waitFor()
      assert.equal(await plain.locator('.mention-tag').count(), 0)
      const [response] = await Promise.all([
        page.waitForResponse(isPost('/api/v1/messaging/dm/' + person.id)), target.click(),
      ])
      assert.ok(response.ok())
      const resolved = (await response.json()).data
      await page.waitForURL(ADMIN_URL + '/channels/' + resolved.id)
      assert.equal(resolved.dmUserId, person.id)
      const { user } = await call('/api/auth/me', { token })
      assert.equal((await dmsWith(wrong, user.id)).length, 0)
    } finally { await context.close() }
  }
}

export async function exerciseMentionDelivery(browser, prisma, seed) {
  const { token } = seed
  const published = await fetch(API_URL + chatCatalogPaths.agentCard, { headers: { authorization: 'Bearer ' + token } })
  assert.equal(published.status, 200)
  const catalog = await published.json()
  assert.equal(catalog.catalogId, AGENT_CARD_CATALOG_ID)
  assert.ok(catalog.$defs.PresenterActionEvent.oneOf.some(event => event.properties.name.const === 'quickAnswer'))
  const { user } = await call('/api/auth/me', { token })
  const invited = await createPerson(token, 'Mira Typesetter', seed.channels[1].id)
  const recipient = await createPerson(token, 'Ellis Binder', seed.channels[1].id)
  const publicRoom = seed.channels[0]
  const privateRoom = await post(token, '/api/v1/messaging/channels', { label: 'Print cost review', scope: 'standalone', visibility: 'protected' })
  const context = await openViewportContext(browser, { name: 'desktop', token })
  try {
    const { page, errors } = await context.newPage()
    await publicChoices(page, publicRoom, token, user.id, invited, recipient)
    const dmThreadId = await directReply(page, privateRoom, token, user.id, invited, recipient)
    const threads = [publicRoom.defaultThreadId, privateRoom.defaultThreadId, dmThreadId]
    assert.equal(await prisma.run.count({ where: { threadId: { in: threads } } }), 0, 'human mention delivery creates no model run')
    assert.deepEqual(errors, [])
    console.log('Nonmember mention choices, private reply delivery and lost-acknowledgement retry passed')
  } finally {
    await context.close()
  }
  await openTeammateMentions(browser, token, publicRoom)
  console.log('Teammate mentions opened the exact direct conversation on desktop and phone')
}

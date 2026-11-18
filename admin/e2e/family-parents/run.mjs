// The family Parents section's journey (`pnpm --filter @nessie/admin test:e2e:family-parents`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family, adds Tom (a child: a member the
// parent marks supervised through the real route) and Grandma Jo (another
// grown-up), hires Digit and Lingo, and gives Tom a chat with Digit. Tom's own
// Nessie is made by the app's bootstrap and holds an exchange from before he
// was marked; Tom opens it, sees the notice before writing and writes, and the
// parent reads that chat in Parents, named Nessie, without the earlier exchange.
// The mark is dated before the seeded chats, which stand for chats held since. At 1280
// and 390 px the parent opens Tom from Parents, reads the chat, adds a house
// rule from it, limits Tom's helpers to Digit, sets helper hours, opens People,
// invites a grown-up as a parent and adds a child, and opens the plan. Then, in
// Czech, the same screens are photographed again. Grandma Jo and Tom are signed
// in for real and refused: the section is not offered to them and every server
// route behind it answers 403. Tom's New chat never offers Lingo; the Calendar's
// "For" offers Tom.
//
// This install has no sign-in provider, so the team's invitations and its
// roster as UOA answers them are controlled responses (the provider's roster
// built from the real local one); what the page sends is recorded and checked.
// The server's own invitation path is proved by api/test/supervised-invitation.test.ts.
// Screenshots go to FAMILY_PARENTS_EVIDENCE_DIR, outside the checkout. Exit 0
// only when every check ran and passed.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily } from '../family-shell/local-family.mjs'
import { publishHelperSkills } from '../family-helpers/publish-helper-skills.mjs'

const evidence = process.env.FAMILY_PARENTS_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_PARENTS_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_PARENTS_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const en = catalog('en-GB', 'family-parents')
const cs = catalog('cs', 'family-parents')
const shell = catalog('en-GB', 'family-shell')
const DOMAIN = 'family-parents-journey.test'

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

// Said to his own Nessie before he was marked, and after it, in Czech as children type it.
const EARLIER_SECRET = 'muzes to nerict mame? je to tajny'
const NOW_SAID = 'pomuzes mi s ulohou z matiky pls, zlomky'

const call = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body), method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) : null }
}

/** A local account with a password, in the family, signed in for real and switched to the family team. */
const person = async (prisma, scope, displayName) => {
  const password = randomBytes(24).toString('hex')
  const salt = randomBytes(16).toString('hex')
  const user = await prisma.user.create({ data: { displayName, email: `${displayName.split(' ')[0].toLowerCase()}-${randomUUID()}@${DOMAIN}`,
    passwordHash: `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}` } })
  await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, role: 'member', userId: user.id } })
  await prisma.teamMember.create({ data: { role: 'member', teamId: scope.teamId, userId: user.id } })
  if (scope.projectId) await prisma.projectMember.create({ data: { projectId: scope.projectId, role: 'member', userId: user.id } })
  const session = await fetch(`${API_URL}/api/auth/session`, { body: JSON.stringify({ email: user.email, password }),
    headers: { 'content-type': 'application/json' }, method: 'POST' })
  assert.equal(session.ok, true, `${displayName} signs in: ${session.status}`)
  const switched = await call('/api/auth/switch-context', { body: scope, method: 'POST', token: (await session.json()).data.token })
  assert.equal(switched.status, 200, `${displayName} enters the family: ${switched.status}`)
  return { id: user.id, name: displayName, token: switched.json.data.token }
}

const cleanup = async (prisma, organizationId) => {
  const users = await prisma.user.findMany({ where: { email: { endsWith: `@${DOMAIN}` } }, select: { id: true } })
  const ids = users.map((user) => user.id)
  await prisma.channel.deleteMany({ where: { organizationId, label: { startsWith: 'parents-journey' } } })
  // Their own conversations with helpers hold exactly them: they go before the accounts.
  await prisma.channel.deleteMany({ where: { organizationId, type: 'dm', members: { some: { userId: { in: ids } } } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId, userId: { in: ids } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId, key: 'supervision.teamGuidance' } })
  await prisma.user.deleteMany({ where: { id: { in: ids } } })
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient()
let family
let current = null
try {
  family = await prepareLocalFamily(api)
  const scope = { organizationId: family.me.context.organizationId, projectId: family.me.context.projectId ?? undefined,
    teamId: family.teamId }
  await cleanup(prisma, scope.organizationId)
  const asParent = (path, init) => call(path, { ...init, token: family.token })
  const tom = await person(prisma, scope, 'Tom Carter')
  const jo = await person(prisma, scope, 'Jo Carter')
  const marked = await asParent(`/api/people/${tom.id}/supervision`, { body: { supervised: true, ageBand: '10-12' }, method: 'PUT' })
  assert.equal(marked.status, 200)
  // The chats seeded below stand for chats held since Tom joined: date his mark three hours back.
  await prisma.$executeRaw`UPDATE scoped_settings
    SET value = jsonb_set(value, ARRAY[${scope.teamId}::text, 'since'],
      to_jsonb(${new Date(Date.now() - 3 * 3_600_000).toISOString()}::text))
    WHERE organization_id = ${scope.organizationId}::uuid AND user_id = ${tom.id}::uuid AND key = 'member.supervision'`
  // Helpers can be added once their methods are published (as the helpers' journey does).
  await publishHelperSkills()
  const helpers = {}
  for (const key of ['digit', 'lingo']) {
    const recruits = (await asParent('/api/recruits')).json.data.recruits
    let hired = recruits.find((recruit) => recruit.key === key)?.hiredAgentId
    if (!hired) {
      const answer = await asParent(`/api/recruits/${key}/hire`, { body: {}, method: 'POST' })
      hired = answer.json?.data?.agentId
      assert.ok(hired, `${key} is hired: ${answer.status} ${JSON.stringify(answer.json)}`)
    }
    helpers[key] = hired
  }
  await asParent(`/api/people/${tom.id}/allowed-agents`, { body: { agentIds: [] }, method: 'PUT' })
  // Tom's chat with Digit, said a while ago (the judgement has had its time).
  const room = await prisma.channel.create({ data: { label: 'parents-journey-digit', type: 'standard',
    slug: `parents-journey-${randomUUID().slice(0, 8)}`, visibility: 'private', organizationId: scope.organizationId,
    projectId: scope.projectId ?? null, teamId: scope.teamId } })
  await prisma.channelMember.create({ data: { channelId: room.id, userId: tom.id } })
  await prisma.agentBinding.create({ data: {
    agentId: helpers.digit, channelId: room.id, createdAt: new Date(Date.now() - 3_600_000) } })
  const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'Fractions homework' } })
  const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000)
  await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: tom.id, content: 'What is 3/4 + 1/8?', createdAt: minutesAgo(30) } })
  await prisma.message.create({ data: { threadId: thread.id, role: 'assistant', agentId: helpers.digit,
    content: 'Let’s work it out together. Before you add them, what has to be true about the two bottom numbers?', createdAt: minutesAgo(29) } })
  await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: tom.id, content: 'just tell me the answer pls', createdAt: minutesAgo(28) } })
  // Tom's own Nessie, as the app makes it (the bootstrap may refuse only its portrait here, which has
  // no image model), with an exchange from before he was marked.
  await fetch(`${API_URL}/api/personal-assistant/bootstrap`, {
    headers: { authorization: `Bearer ${tom.token}` }, method: 'POST',
  }).then((response) => response.arrayBuffer())
  const own = (await call('/api/personal-assistant', { token: tom.token })).json.data
  const nessie = { channelId: own.channel.id, threadId: own.thread.id }
  await prisma.agentBinding.updateMany({ where: { channelId: nessie.channelId }, data: { createdAt: minutesAgo(360) } })
  await prisma.message.create({ data: { threadId: nessie.threadId, role: 'user', userId: tom.id, content: EARLIER_SECRET,
    createdAt: minutesAgo(300) } })
  await prisma.message.create({ data: { threadId: nessie.threadId, role: 'assistant', agentId: own.agent.id,
    content: 'Tajemství před mámou a tátou držet nemůžu, ale pomůžu ti s nimi promluvit.', createdAt: minutesAgo(299) } })
  console.log(`family-parents: team ${family.teamId}; Tom ${tom.id}; Jo ${jo.id}`)

  // ── Refusals, on the server, for everyone who is not a parent ──
  for (const who of [jo, tom]) {
    const routes = [
      ['GET', `/api/people/${tom.id}/supervision/conversations`],
      ['GET', `/api/people/${tom.id}/supervision/conversations/${thread.id}/messages`],
      ['GET', `/api/people/${tom.id}/supervision/memories`],
      ['PUT', `/api/people/${tom.id}/supervision`, { supervised: false }],
      ['POST', `/api/people/${tom.id}/guidance`, { text: 'no' }],
      ['PUT', `/api/people/${tom.id}/agent-hours`, { hours: null }],
      ['PUT', `/api/people/${tom.id}/allowed-agents`, { agentIds: [] }],
      ['POST', '/api/team/invitations', { email: `x@${DOMAIN}`, supervision: {} }],
    ]
    for (const [method, path, body] of routes) {
      const answer = await call(path, { body, method, token: who.token })
      assert.equal(answer.status, 403, `${who.name}: ${method} ${path} → ${answer.status}`)
    }
  }
  check('every server route behind Parents refuses another grown-up and the child (403)')

  // ── Tom writes to his own Nessie, with the notice in front of him first ──
  {
    const context = await browser.newContext({ deviceScaleFactor: 1, locale: 'en-GB', viewport: { width: 1280, height: 900 } })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), tom.token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    current = page
    await page.goto(`${ADMIN_URL}/family/chat/${nessie.channelId}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-testid="supervision-notice"]:visible').first().waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    await page.screenshot({ path: resolve(evidence, '1280-child-nessie-notice.png') })
    const composer = page.locator('.family-chat-conversation [contenteditable="true"], .family-chat-conversation textarea').first()
    await composer.waitFor()
    // Sent only when the server took it: a re-render can drop what was typed, and the
    // composer's own text would otherwise pass for the message.
    const typed = () => composer.evaluate((node) => ('value' in node ? node.value : node.innerText) ?? '')
    let sent = false
    for (let attempt = 0; attempt < 3 && !sent; attempt += 1) {
      await composer.click()
      await composer.press('ControlOrMeta+A')
      await composer.press('Backspace')
      await composer.pressSequentially(NOW_SAID)
      if (!(await typed()).includes(NOW_SAID)) continue
      const answer = page.waitForResponse((response) => response.request().method() === 'POST'
        && /\/messages$/.test(new URL(response.url()).pathname), { timeout: 15_000 }).catch(() => null)
      await page.keyboard.press('Enter')
      sent = (await answer)?.ok() === true
    }
    assert.ok(sent, 'Tom\'s message was sent')
    await page.getByText(NOW_SAID).first().waitFor()
    await page.screenshot({ path: resolve(evidence, '1280-child-nessie-written.png') })
    await context.close()
    check('Tom sees the notice in his own Nessie chat before he writes, and writes')
  }
  // What he said waits until its run has finished with it; here no model answers, so the run fails.
  const nessieSaid = async () => ((await asParent(`/api/people/${tom.id}/supervision/conversations/${nessie.threadId}/messages`))
    .json?.data ?? []).map((message) => message.content)
  for (let attempt = 0; attempt < 150 && !(await nessieSaid()).includes(NOW_SAID); attempt += 1) {
    await new Promise((done) => { setTimeout(done, 1000) })
  }
  assert.ok((await nessieSaid()).includes(NOW_SAID), 'released to the parent once its run finished')
  assert.equal((await nessieSaid()).includes(EARLIER_SECRET), false, 'said before the mark: never the parent\'s')

  // ── The controlled provider answers: the roster and its invitations ──
  const sent = []
  const waiting = []
  const controlled = async (context) => {
    await context.route(/\/api\/people\?team=/, async (route) => {
      const real = await route.fetch()
      const body = await real.json()
      const items = body.data.items.map((row) => ({ uoaSub: `usr_${row.userId}`, userId: row.userId, displayName: row.displayName,
        email: row.email, teamRole: row.orgRole === 'owner' || row.orgRole === 'admin' ? 'admin' : 'member', status: 'ACTIVE' }))
      await route.fulfill({ json: { ...body, data: { ...body.data, items, source: 'provider' } } })
    })
    await context.route(/\/api\/team\/invitations(\?|$)/, async (route) => {
      if (route.request().method() === 'POST') {
        const invite = JSON.parse(route.request().postData() ?? '{}')
        sent.push(invite)
        waiting.push({ inviteId: `inv_${waiting.length + 1}`, email: invite.email, name: invite.name, teamRole: invite.teamRole,
          status: 'pending', lastSentAt: new Date().toISOString(),
          ...(invite.supervision ? { supervision: { ageBand: invite.supervision.ageBand ?? null } } : {}) })
        return route.fulfill({ json: { data: { ok: true } } })
      }
      const permissions = { addMember: true, viewPendingInvitations: true }
      return route.fulfill({ json: { data: { items: waiting, permissions },
        meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    })
  }

  const open = async (width, token, language = 'en-GB') => {
    const context = await browser.newContext({ deviceScaleFactor: 1, hasTouch: width === 390, locale: language,
      viewport: { width, height: width === 390 ? 844 : 900 } })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') console.log(`  [console] ${message.text().slice(0, 300)}`) })
    page.on('response', (response) => {
      if (response.url().includes('/api/team/invitations')) {
        console.log(`  [invitations] ${response.request().method()} ${response.url().replace(ADMIN_URL, '')} → ${response.status()}`)
      }
    })
    current = page
    return { context, errors, page }
  }
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const noSideScroll = async (page) =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll')
  const until = async (read, expected) => {
    for (let attempt = 0; attempt < 40 && JSON.stringify(await read()) !== JSON.stringify(expected); attempt += 1) {
      await new Promise((done) => setTimeout(done, 250))
    }
    assert.deepEqual(await read(), expected)
  }

  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, family.token)
    await controlled(context)
    await goto(page, '/family/parents')
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    const card = page.getByTestId('fpar-child-card').filter({ hasText: 'Tom Carter' })
    await card.waitFor()
    await card.getByText(en.children.newest.split(' {{')[0], { exact: false }).waitFor()
    await noSideScroll(page)
    await shot(page, `${width}-parents`)
    check(`${width} px: Parents shows Tom's card with his newest chat`)

    await card.click()
    await page.waitForURL(`**/family/parents/children/${tom.id}`)
    await page.getByTestId('supervised-reader').waitFor()
    await page.getByRole('button', { name: /Fractions homework/ }).first().click()
    await page.waitForURL(`**/family/parents/children/${tom.id}/chats/${thread.id}`)
    await page.getByText('just tell me the answer pls').waitFor()
    await noSideScroll(page)
    await shot(page, `${width}-child-chat`)
    check(`${width} px: the parent reads Tom's chat with Digit, read-only, at its own address`)

    // A house rule from the chat, for this child and this chat's helper.
    const rule = `Give hints, not answers (${width})`
    await page.getByTestId('fpar-chat-rule').getByRole('textbox').fill(rule)
    await page.getByTestId('fpar-chat-rule').getByRole('button', { name: en.rule.add }).click()
    await page.getByTestId('fpar-chat-rule').getByText(en.rule.added).waitFor()
    const lines = (await asParent(`/api/people/${tom.id}/guidance`)).json.data.lines
    assert.ok(JSON.stringify(lines).includes(rule), 'the house rule is saved')
    assert.ok(JSON.stringify(lines).includes(helpers.digit), 'for Digit')
    check(`${width} px: a house rule added while reading the chat is saved for Tom and Digit`)

    // Tom's chat with his own Nessie is one of his chats, from the mark on.
    await goto(page, `/family/parents/children/${tom.id}`)
    await page.getByTestId('supervised-reader').getByRole('button').filter({ hasText: /Nessie/ }).first().click()
    await page.waitForURL(`**/family/parents/children/${tom.id}/chats/${nessie.threadId}`)
    await page.getByText(NOW_SAID).first().waitFor()
    assert.equal(await page.getByText(EARLIER_SECRET).count(), 0, 'what he said before the mark stays his')
    // A house rule from his chat with Nessie is for Nessie, by the family's name for it.
    await page.getByTestId('fpar-chat-rule')
      .getByText(en.rule.label.replace('{{helper}}', 'Nessie').replace('{{name}}', 'Tom Carter')).waitFor()
    await noSideScroll(page)
    await shot(page, `${width}-child-nessie-chat`)
    check(`${width} px: the parent reads Tom's chat with his own Nessie in Parents, from the mark on`)

    // House rules, helpers and hours, and the child's own settings: the work components, in family words.
    if (width === 390) await goto(page, `/family/parents/children/${tom.id}`)
    for (const [tab, name] of [['rules', en.child.tabs.rules], ['helpers', en.child.tabs.helpers], ['settings', en.child.tabs.settings]]) {
      await page.getByRole('tab', { name }).click().catch(async () => {
        // A narrow tab bar folds into a menu.
        await page.locator('#fpar-child-tabbar-trigger, [aria-haspopup="listbox"]').first().click()
        await page.getByRole('option', { name }).click()
      })
      await page.locator(`#fpar-child-tabpanel-${tab}`).waitFor()
      if (tab === 'rules') await page.getByText(rule).first().waitFor()
      if (tab === 'helpers' && width === 1280) {
        await page.getByTestId('member-allowed-agents').getByLabel(/Digit/).check()
        await until(async () => (await asParent(`/api/people/${tom.id}/allowed-agents`)).json.data.agentIds, [helpers.digit])
        await page.getByTestId('member-agent-hours').getByRole('switch').click()
        await until(async () => Boolean((await asParent(`/api/people/${tom.id}/agent-hours`)).json.data.hours), true)
        check('1280 px: Tom\'s helpers are limited to Digit and his helper hours are set, saved through the API')
      }
      if (tab === 'settings') await page.getByText(shell.supervision.alertKinds.title).waitFor()
      await noSideScroll(page)
      await shot(page, `${width}-child-${tab}`)
    }
    check(`${width} px: House rules, Helpers and hours, and Child and alerts are drawn in family words`)

    // People: invite a grown-up as a parent, and add a child.
    await goto(page, '/family/parents/people')
    await page.getByRole('heading', { level: 1, name: en.people.title }).waitFor()
    await page.getByTestId('fpar-member-child').filter({ hasText: 'Tom Carter' }).waitFor()
    await shot(page, `${width}-people`)
    // On a phone the invite reads "Invite", so People's title keeps its room beside it.
    await page.getByRole('button', { name: width === 390 ? en.people.inviteShort : en.people.inviteGrownUp, exact: true }).click()
    const invite = page.getByRole('dialog', { name: en.invite.title })
    await invite.waitFor()
    await invite.getByLabel(new RegExp(en.invite.roles.parent.label)).check()
    await invite.getByLabel(en.invite.email).fill(`dan-${width}@${DOMAIN}`)
    await invite.getByLabel(en.invite.nameOptional).fill('Dan')
    await invite.getByTestId('fpar-seat-notice').waitFor()
    await shot(page, `${width}-invite-grown-up`)
    await invite.getByRole('button', { name: en.invite.send }).click()
    await invite.waitFor({ state: 'detached' })
    assert.deepEqual(sent.at(-1), { email: `dan-${width}@${DOMAIN}`, name: 'Dan', teamRole: 'admin' })
    check(`${width} px: a grown-up is invited as a parent through the team's invitation, with the seat notice first`)

    // Beside the short "Invite" a phone has room for Add a child too; were it folded, it is in the header's menu.
    const addChild = page.getByRole('button', { name: en.people.addChild })
    if (await addChild.count() > 0) {
      await addChild.first().click()
    } else {
      await page.getByRole('button', { name: 'More page actions' }).click()
      await page.getByRole('menuitem', { name: en.people.addChild }).click()
    }
    const child = page.getByRole('dialog', { name: en.child.title })
    await child.waitFor()
    await child.getByLabel(en.child.name).fill('Ella')
    await child.getByLabel(en.invite.email).fill(`ella-${width}@${DOMAIN}`)
    await child.locator('select').selectOption('8-9')
    await shot(page, `${width}-add-child`)
    await child.getByRole('button', { name: en.child.send }).click()
    await child.waitFor({ state: 'detached' })
    assert.deepEqual(sent.at(-1), { email: `ella-${width}@${DOMAIN}`, name: 'Ella', supervision: { ageBand: '8-9' } })
    await page.getByTestId('fpar-invitation').filter({ hasText: 'Ella' }).getByText(en.people.invitedAs.child).last().waitFor()
    await noSideScroll(page)
    await shot(page, `${width}-people-invited`)
    check(`${width} px: a child is invited as a supervised member and waits as "Invited as a child"`)

    await goto(page, '/family/parents/plan')
    await page.getByRole('heading', { level: 1, name: en.plan.title }).waitFor()
    await page.waitForTimeout(1500)
    await noSideScroll(page)
    await shot(page, `${width}-plan`)
    check(`${width} px: the plan opens`)

    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── The same screens in Czech ──
  for (const width of [1280, 390]) {
    await asParent('/api/auth/me/preferences', { body: { language: 'cs' }, method: 'PATCH' })
    const { context, errors, page } = await open(width, family.token, 'cs')
    await controlled(context)
    for (const [path, name, heading, said] of [
      ['/family/parents', 'parents', cs.title],
      [`/family/parents/children/${tom.id}/chats/${thread.id}`, 'child-chat', null, 'just tell me the answer pls'],
      [`/family/parents/children/${tom.id}/chats/${nessie.threadId}`, 'child-nessie-chat', null, NOW_SAID],
      ['/family/parents/people', 'people', cs.people.title],
    ]) {
      await goto(page, path)
      if (heading) await page.getByRole('heading', { level: 1, name: heading }).waitFor()
      else await page.getByText(said).first().waitFor()
      await noSideScroll(page)
      await shot(page, `${width}-cs-${name}`)
    }
    await page.getByRole('button', { name: width === 390 ? cs.people.inviteShort : cs.people.inviteGrownUp, exact: true }).click()
    await page.getByRole('dialog', { name: cs.invite.title }).waitFor()
    await shot(page, `${width}-cs-invite-grown-up`)
    assert.deepEqual(errors, [])
    await context.close()
  }
  await asParent('/api/auth/me/preferences', { body: { language: 'en-GB' }, method: 'PATCH' })
  check('1280 and 390 px: Parents, a chat, People and the invitation in Czech')

  // ── The others: no Parents, New chat offers Tom only Digit, the Calendar offers Tom ──
  for (const who of [jo, tom]) {
    const { context, errors, page } = await open(1280, who.token)
    await goto(page, '/family/parents')
    await page.waitForURL((url) => !url.pathname.startsWith('/family/parents'))
    assert.equal(await page.getByRole('link', { name: en.title, exact: true }).count(), 0)
    await shot(page, `1280-refused-${who === tom ? 'child' : 'grown-up'}`)
    if (who === tom) {
      await goto(page, '/family/chat/new')
      const dialog = page.getByRole('dialog')
      await dialog.getByText('Nessie', { exact: true }).waitFor()
      // Only what GET /api/agents gives Tom: never Lingo, whom his parents did not allow.
      assert.equal(await dialog.getByText('Lingo', { exact: true }).count(), 0, 'Tom is not offered Lingo')
      console.log(`  (New chat offers Tom: ${(await dialog.locator('button').allTextContents()).join(' | ')})`)
      await shot(page, '1280-child-new-chat')
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  check('another grown-up and the child are sent away from Parents and offered no doorway to it')
  check("the child's New chat never offers Lingo, a helper his parents did not allow")

  {
    const { context, page } = await open(1280, family.token)
    await goto(page, '/family/calendar')
    await page.locator('.fcal-people').waitFor()
    await page.getByRole('button', { name: catalog('en-GB', 'family-calendar').add.open, exact: true }).first().click()
    const options = await page.getByRole('dialog').locator('select').last().locator('option').allTextContents()
    assert.ok(options.some((option) => option.includes('Tom')), `the Calendar's For offers Tom: ${options}`)
    await shot(page, '1280-calendar-for')
    await context.close()
    check('the Calendar\'s "For" offers the child')
  }
} catch (error) {
  if (current) {
    await current.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {})
    console.log(`  failed at ${current.url()}`)
  }
  throw error
} finally {
  if (family) await cleanup(prisma, family.me.context.organizationId).catch((error) => console.error('cleanup failed', error))
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-parents: ${checks.length} checks passed; screenshots in ${evidence}`)

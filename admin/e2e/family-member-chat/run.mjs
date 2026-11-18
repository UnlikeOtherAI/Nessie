// Members start their own chats (`pnpm --filter @nessie/admin test:e2e:family-member-chat`).
// Headless, against a real local API and admin on this worktree's ports, on a
// fresh migrated database (docs/testing/focused-gates/family-member-chat.md).
//
// A family: Tom, a child a parent allowed Digit and not Lingo, starts a chat
// with Digit from New chat and from Home, sees the supervision notice, and is
// never offered Lingo (the server refuses it too); Jo, another grown-up, starts
// a chat with a helper from its card on Helpers. Then the same team as a work
// team: an admin turns "Members may start a chat" on for one agent on its
// Access tab, and Jo, an ordinary member, starts a conversation with it from
// New message, while the agent whose switch is off is neither offered nor
// accepted. Each at 1280 and 390 px, in English and Czech. Screenshots go to
// FAMILY_MEMBER_CHAT_EVIDENCE_DIR, outside the checkout. Exit 0 only when every
// check ran and passed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily, setTeamInterface } from '../family-shell/local-family.mjs'
import { publishHelperSkills } from '../family-helpers/publish-helper-skills.mjs'
import { call, cleanup, person } from '../family-home/seed.mjs'

const evidence = process.env.FAMILY_MEMBER_CHAT_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence),
  'Set FAMILY_MEMBER_CHAT_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_MEMBER_CHAT_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const words = (locale) => ({
  chat: catalog(locale, 'family-chat'),
  helpers: catalog(locale, 'family-helpers'),
  page: catalog(locale, 'agentPage'),
  channels: catalog(locale, 'channels'),
})
const LANGUAGES = [['en-GB', words('en-GB')], ['cs', words('cs')]]
const WIDTHS = [1280, 390]

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }
const until = async (read, expected, what) => {
  for (let attempt = 0; attempt < 60 && JSON.stringify(await read()) !== JSON.stringify(expected); attempt += 1) {
    await new Promise((done) => setTimeout(done, 250))
  }
  assert.deepEqual(await read(), expected, what)
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient()
let family
let current = null
try {
  family = await prepareLocalFamily(api)
  await cleanup(prisma, family.me.context.organizationId)
  const organizationId = family.me.context.organizationId
  const scope = { organizationId, projectId: family.me.context.projectId ?? undefined, teamId: family.teamId }
  const asParent = (path, init) => call(path, { ...init, token: family.token })

  const open = async (width, token, language) => {
    const context = await browser.newContext({ deviceScaleFactor: 1, hasTouch: width === 390, locale: language,
      viewport: { width, height: width === 390 ? 844 : 900 } })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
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
    await page.waitForTimeout(400)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const noSidewaysScroll = async (page) =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll')
  /** Every one-to-one chat a person has with an agent goes, so each pass starts one afresh. */
  const forgetChats = (userId) => prisma.channel.deleteMany({ where: { organizationId, type: 'dm',
    members: { some: { userId } }, agentBindings: { some: {} }, systemChannelType: null } })

  // ── The family ──
  const tom = await person(prisma, scope, 'Tom Carter')
  const jo = await person(prisma, scope, 'Jo Carter')
  // Members of the family's own project, as the parent is, so the family chat is theirs too.
  const teamRow = await prisma.team.findUniqueOrThrow({ where: { id: family.teamId }, select: { projectId: true } })
  for (const member of [tom, jo]) {
    const membership = { projectId: teamRow.projectId, userId: member.id }
    await prisma.projectMember.upsert({ where: { projectId_userId: membership },
      create: { ...membership, role: 'member' }, update: {} })
  }
  assert.equal((await asParent(`/api/people/${tom.id}/supervision`, {
    body: { supervised: true, ageBand: '10-12' }, method: 'PUT' })).status, 200)
  await publishHelperSkills()
  const helpers = {}
  for (const key of ['digit', 'lingo']) {
    const hired = await asParent(`/api/recruits/${key}/hire`, { body: {}, method: 'POST' })
    helpers[key] = hired.json?.data?.agentId
    assert.ok(helpers[key], `${key} is hired: ${hired.status} ${JSON.stringify(hired.json)}`)
  }
  assert.equal((await asParent(`/api/people/${tom.id}/allowed-agents`, {
    body: { agentIds: [helpers.digit] }, method: 'PUT' })).status, 200)
  console.log(`family-member-chat: team ${family.teamId}; Tom ${tom.id}; Jo ${jo.id}`)

  // The server's own answers, before any screen.
  const listed = async (token) => (await call('/api/agents', { token })).json.data
  const tomSees = await listed(tom.token)
  assert.deepEqual(tomSees.filter((agent) => !agent.systemManaged).map((agent) => [agent.id, agent.dmAddressable]),
    [[helpers.digit, true]], 'Tom is listed Digit, which he may start a chat with, and not Lingo')
  const joSees = await listed(jo.token)
  assert.deepEqual(new Set(joSees.filter((agent) => !agent.systemManaged).map((agent) => agent.id)),
    new Set([helpers.digit, helpers.lingo]), 'Jo is listed both helpers')
  const refused = await call('/api/channels/conversations', { body: { agentIds: [helpers.lingo] }, method: 'POST',
    token: tom.token })
  assert.deepEqual([refused.status, refused.json?.error?.code], [403, 'AGENT_NOT_ALLOWED'])
  const withDad = await call('/api/channels/conversations', { body: { agentIds: [helpers.digit], userIds: [jo.id] },
    method: 'POST', token: tom.token })
  assert.deepEqual([withDad.status, withDad.json?.error?.code], [403, 'AGENT_CONVERSATION_ONE_TO_ONE_ONLY'])
  check('the server lists Tom only Digit and refuses him Lingo and a chat with Digit and someone else; Jo is listed both')

  for (const width of WIDTHS) {
    for (const [language, copy] of LANGUAGES) {
      const label = `${width}-${language}`
      // Tom, from New chat.
      await forgetChats(tom.id)
      {
        const { context, errors, page } = await open(width, tom.token, language)
        await goto(page, '/family/chat/new')
        const digit = page.getByRole('button', { name: /^Digit/ })
        await digit.waitFor()
        await page.getByRole('button', { name: copy.chat.nessie, exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: /^Lingo/ }).count(), 0, 'Lingo is not offered')
        await digit.click()
        await shot(page, `${label}-child-new-chat`)
        await page.getByRole('button', { name: copy.chat.new.start, exact: true }).click()
        await page.waitForURL(/\/family\/chat\/[0-9a-f-]{36}$/u)
        await page.getByTestId('supervision-notice').waitFor()
        await noSidewaysScroll(page)
        await shot(page, `${label}-child-digit-chat`)
        const channelId = page.url().split('/').pop()
        const room = await prisma.channel.findUniqueOrThrow({ where: { id: channelId }, select: {
          agentBindings: { select: { agentId: true } }, members: { select: { userId: true } }, type: true } })
        assert.deepEqual([room.type, room.members.map((m) => m.userId), room.agentBindings.map((b) => b.agentId)],
          ['dm', [tom.id], [helpers.digit]])
        assert.deepEqual(errors, [])
        await context.close()
      }
      check(`${label}: Tom starts his own chat with Digit from New chat, is never offered Lingo, and sees the notice`)

      // Tom, from Home.
      await forgetChats(tom.id)
      {
        const { context, errors, page } = await open(width, tom.token, language)
        await goto(page, '/family')
        const card = page.getByTestId('fhome-child-helpers')
        await card.getByTestId('fhome-child-helper-digit').waitFor()
        assert.equal(await card.getByTestId('fhome-child-helper-lingo').count(), 0, 'Lingo is not on his Home')
        await card.getByTestId('fhome-child-helper-digit').locator('small')
          .getByText(copy.helpers.helper.digit.job, { exact: true }).waitFor()
        await noSidewaysScroll(page)
        await shot(page, `${label}-child-home`)
        await card.getByTestId('fhome-child-helper-digit').click()
        await page.waitForURL(/\/family\/chat\/[0-9a-f-]{36}$/u)
        await page.getByTestId('supervision-notice').waitFor()
        await shot(page, `${label}-child-home-digit-chat`)
        assert.deepEqual(errors, [])
        await context.close()
      }
      check(`${label}: Tom's Home shows Digit with its job and not Lingo, and Digit opens his chat with the notice`)

      // Jo, from a helper's card on Helpers.
      await forgetChats(jo.id)
      {
        const { context, errors, page } = await open(width, jo.token, language)
        await goto(page, '/family/helpers')
        const chatWithLingo = page.getByTestId(`family-helper-chat-${helpers.lingo}`)
        await chatWithLingo.waitFor()
        await page.getByTestId(`family-helper-chat-${helpers.digit}`).waitFor()
        await page.getByTestId('family-helper-lingo').getByText(copy.helpers.helper.lingo.job, { exact: true }).waitFor()
        assert.equal(await page.getByText(copy.helpers.access.error, { exact: true }).count(), 0, 'every card reads')
        await noSidewaysScroll(page)
        await shot(page, `${label}-grown-up-helpers`)
        await chatWithLingo.click()
        await page.waitForURL(/\/family\/chat\/[0-9a-f-]{36}$/u)
        assert.equal(await page.getByTestId('supervision-notice').count(), 0, 'nobody reads a grown-up\'s chat')
        await shot(page, `${label}-grown-up-lingo-chat`)
        assert.deepEqual(errors, [])
        await context.close()
      }
      check(`${label}: Jo, another grown-up, starts a chat with Lingo from its card on Helpers`)
    }
  }

  // ── The same team as a work team ──
  setTeamInterface(family.teamId, 'work')
  const workAgent = (name, role) => prisma.agent.create({ data: {
    name, organizationId, ownerUserId: family.me.user.id, projectId: teamRow.projectId, role,
    systemPrompt: `You are ${name}. Keep answers short.`, teamId: family.teamId,
  } })
  const desk = await workAgent('Research desk', 'research')
  const ops = await workAgent('Ops bot', 'operations')
  for (const [index, width] of WIDTHS.entries()) {
    for (const [language, copy] of LANGUAGES) {
      const label = `${width}-${language}`
      await forgetChats(jo.id)
      // An admin turns it on (and, after the first pass, finds it on), on the agent's Access tab.
      {
        if (index > 0 || language !== 'en-GB') await prisma.agent.update({ where: { id: desk.id },
          data: { membersMayStartChat: false } })
        const { context, errors, page } = await open(width, family.token, language)
        await goto(page, `/admin/agents/${desk.id}?tab=access`)
        const toggle = page.getByRole('switch', { name: copy.page.access.memberChatLabel })
        await toggle.waitFor()
        await page.getByText(copy.page.access.memberChatHelp, { exact: true }).waitFor()
        assert.equal(await toggle.getAttribute('aria-checked'), 'false')
        await toggle.click()
        await until(async () => (await prisma.agent.findUniqueOrThrow({ where: { id: desk.id } })).membersMayStartChat,
          true, 'the switch saved')
        // The page reads the agent again after the save; the switch stays on through it.
        await until(() => toggle.getAttribute('aria-checked'), 'true', 'the switch is drawn on')
        await page.reload({ waitUntil: 'domcontentloaded' })
        await until(() => toggle.getAttribute('aria-checked'), 'true', 'and on after a reload')
        await noSidewaysScroll(page)
        await shot(page, `${label}-work-admin-switch-on`)
        assert.deepEqual(errors, [])
        await context.close()
      }
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: desk.id } })).membersMayStartChat, true)
      check(`${label}: an admin turns "Members may start a chat" on for Research desk on its Access tab, saved when pressed`)

      // Jo, an ordinary member, from New message.
      {
        const { context, errors, page } = await open(width, jo.token, language)
        await goto(page, '/channels/new')
        const to = page.getByRole('textbox', { name: copy.channels.compose.to, exact: true })
        await to.waitFor()
        await to.fill('Ops')
        await page.waitForTimeout(600)
        assert.equal(await page.getByRole('button', { name: /Ops bot/u }).count(), 0, 'the agent whose switch is off is not offered')
        await to.fill('Research')
        const option = page.getByRole('button', { name: /Research desk/u })
        await option.first().waitFor()
        await shot(page, `${label}-work-member-new-message`)
        await option.first().click()
        const message = width === 1280 ? 'Can you find last quarter\'s churn numbers?' : 'Najdeš mi čísla za minulé čtvrtletí?'
        await page.getByRole('textbox', { name: copy.channels.compose.messagePlaceholder }).last().fill(message)
        await page.keyboard.press('Enter')
        await page.waitForURL(/\/channels\/[0-9a-f-]{36}\/threads\/[0-9a-f-]{36}/u)
        await page.getByText(message).first().waitFor()
        await noSidewaysScroll(page)
        await shot(page, `${label}-work-member-conversation`)
        const channelId = /\/channels\/([0-9a-f-]{36})\//u.exec(page.url())[1]
        const room = await prisma.channel.findUniqueOrThrow({ where: { id: channelId }, select: {
          agentBindings: { select: { agentId: true } }, members: { select: { userId: true } }, type: true } })
        assert.deepEqual([room.type, room.members.map((m) => m.userId), room.agentBindings.map((b) => b.agentId)],
          ['dm', [jo.id], [desk.id]])
        assert.deepEqual(errors, [])
        await context.close()
      }
      const opsRefused = await call('/api/channels/conversations', { body: { agentIds: [ops.id] }, method: 'POST',
        token: jo.token })
      assert.equal(opsRefused.status, 403)
      check(`${label}: Jo starts a conversation with Research desk from New message; Ops bot is neither offered nor accepted`)
    }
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
console.log(`family-member-chat: ${checks.length} checks passed; screenshots in ${evidence}`)

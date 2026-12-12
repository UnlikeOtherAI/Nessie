// The member agent rules journey (`pnpm --filter @nessie/admin test:e2e:member-rules`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It seeds, in the signed-in owner's team, a member with a conversation with
// an agent and a second agent, and marks the member supervised. Then at 1280
// and 390 px: Admin › People › the member › Supervision, with Guidance (add a
// Czech line for every agent and an English one for one agent, change one,
// remove one), the lines for every supervised member, Hours (on, a day off,
// times past midnight, the zone) and Agents they may use (tick one, untick
// it). Then, as the member, the guidance notice in their conversation with the
// agent and none of the guidance's text anywhere. It removes what it added.
// Screenshots go to MEMBER_RULES_EVIDENCE_DIR, outside the checkout.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = process.env.MEMBER_RULES_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set MEMBER_RULES_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'MEMBER_RULES_EVIDENCE_DIR must be outside the checkout')
assert.ok(databaseUrl(), 'Export DATABASE_URL for the local database first')
await mkdir(evidence, { recursive: true })

const OWNER = { displayName: 'Sarah Carter', email: 'family-local@example.test', password: 'family-local-password' }
const CZECH = 'Dávej nápovědy, ne odpovědi.'
const FOR_DIGIT = "Don't discuss diets or weight. Tell him to ask us."
const EVERY_CHILD = 'Keine Süßigkeiten vor dem Abendessen.'

const request = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}

const signInOwner = async (apiServer) => {
  const bootstrapToken = readBootstrapToken(apiServer)
  if (bootstrapToken) {
    return (await request('/api/auth/bootstrap', { body: { bootstrapToken, ...OWNER }, method: 'POST' })).token
  }
  return (await request('/api/auth/dev-login')).token
}

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const agentNamed = async (prisma, ownerToken, { organizationId, teamId }, name, systemPrompt) =>
  await prisma.agent.findFirst({ where: { organizationId, teamId, name, deletedAt: null }, select: { id: true } })
    ?? await request('/api/v1/agents', { body: { name, speakingStyle: 'Patient.', systemPrompt }, method: 'POST', token: ownerToken })

/** A supervised member with a conversation with Digit, and Lingo beside it. */
const seed = async (ownerToken) => {
  const me = await request('/api/auth/me', { token: ownerToken })
  const { organizationId, teamId } = me.context
  const suffix = randomUUID().slice(0, 8)
  const child = { displayName: 'Tom Carter', email: `tom-${suffix}@example.test`, password: `tom-${suffix}-password` }
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl() })
  const earlier = { email: { startsWith: 'tom-', endsWith: '@example.test' } }
  await prisma.channel.updateMany({
    where: { organizationId, deletedAt: null, members: { some: { user: earlier } } },
    data: { archivedAt: new Date(), deletedAt: new Date() },
  })
  await prisma.teamMember.deleteMany({ where: { teamId, user: earlier } })
  try {
    const created = await request('/api/v1/identity/users', { body: { ...child, role: 'member' }, method: 'POST', token: ownerToken })
    const digit = await agentNamed(prisma, ownerToken, me.context, 'Digit', 'You help with maths by asking for the next step.')
    const lingo = await agentNamed(prisma, ownerToken, me.context, 'Lingo', 'You help with languages.')
    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId, userId: created.id } },
      create: { teamId, userId: created.id, role: 'member' }, update: {},
    })
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
    const channel = await prisma.channel.create({ data: {
      label: 'Digit', type: 'dm', dmKey: [organizationId, teamId, created.id, 'agent', digit.id].join(':'),
      organizationId, projectId: team.projectId, teamId, visibility: 'private',
    } })
    await prisma.channelMember.create({ data: { channelId: channel.id, userId: created.id } })
    await prisma.agentBinding.create({ data: { agentId: digit.id, channelId: channel.id } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Fractions homework', agentId: digit.id } })
    await prisma.message.create({ data: { threadId: thread.id, content: 'can u help with 3/4 + 1/8', role: 'user',
      userId: created.id } })
    await request(`/api/v1/identity/people/${created.id}/supervision`, { body: { supervised: true, ageBand: '8-9' }, method: 'PUT',
      token: ownerToken })
    const session = await request('/api/auth/session', { body: { email: child.email, password: child.password }, method: 'POST' })
    return { childId: created.id, childToken: session.token, channelId: channel.id, threadId: thread.id,
      digitId: digit.id, lingoId: lingo.id }
  } finally {
    await prisma.$disconnect()
  }
}

const cleanUp = async (seeded, ownerToken) => {
  const member = await request(`/api/v1/identity/people/${seeded.childId}/guidance`, { token: ownerToken })
  for (const line of member.lines) {
    await request(`/api/v1/identity/people/${seeded.childId}/guidance/${line.id}`, { method: 'DELETE', token: ownerToken })
  }
  const team = await request('/api/v1/identity/supervision/guidance', { token: ownerToken })
  for (const line of team.lines.filter((entry) => entry.text === EVERY_CHILD)) {
    await request(`/api/v1/identity/supervision/guidance/${line.id}`, { method: 'DELETE', token: ownerToken })
  }
  await request(`/api/v1/identity/people/${seeded.childId}/agent-hours`, { body: { hours: null }, method: 'PUT', token: ownerToken })
  await request(`/api/v1/identity/people/${seeded.childId}/allowed-agents`, { body: { agentIds: [] }, method: 'PUT', token: ownerToken })
  await request(`/api/v1/identity/people/${seeded.childId}/supervision`, { body: { supervised: false }, method: 'PUT', token: ownerToken })
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
let ownerToken
let seeded
try {
  ownerToken = await signInOwner(api)
  seeded = await seed(ownerToken)
  console.log(`member-rules: member ${seeded.childId}`)

  const open = async ({ width, token }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 900 },
      timezoneId: 'Europe/Prague',
    })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    return { context, errors, page }
  }
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  const settle = async (page) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
  }
  const shot = async (page, name, locator) => {
    await settle(page)
    if (locator) await locator.screenshot({ path: resolve(evidence, `${name}.png`) })
    else await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }

  for (const width of [1280, 390]) {
    const owner = await open({ width, token: ownerToken })
    const { page } = owner
    try {
    await goto(page, '/admin/people')
    await page.locator('[data-testid="local-people"]').getByText('Tom Carter', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'More actions for Tom Carter' }).click()
    await page.getByRole('menuitem', { name: 'Supervision' }).click()
    const guidance = page.locator('[data-testid="member-guidance"]')
    await guidance.waitFor()
    const dialog = page.getByRole('dialog')
    await shot(page, `${width}-rules-empty`)

    // Guidance: a Czech line for every agent, an English one for Digit; change one; remove one.
    const list = page.locator('[data-testid="member-guidance-list"]')
    await list.locator('[data-testid="member-guidance-list-draft"]').fill(CZECH)
    await list.locator('[data-testid="member-guidance-list-add"]').click()
    await list.getByText(CZECH).waitFor()
    await list.locator('[data-testid="member-guidance-list-draft"]').fill(`${FOR_DIGIT} (draft)`)
    await list.locator('#member-guidance-list-agent').selectOption({ label: 'Digit' })
    await list.locator('[data-testid="member-guidance-list-add"]').click()
    await list.getByText(`${FOR_DIGIT} (draft)`).waitFor()
    const digitLine = list.locator('[data-testid="member-guidance-list-line"]').filter({ hasText: '(draft)' })
    await digitLine.getByText('For: Digit').waitFor()
    await digitLine.getByRole('button', { name: 'Edit' }).click()
    // While it is being changed, the line's text is in its box, not on the line.
    const editing = list.locator('[data-testid="member-guidance-list-line"]')
      .filter({ has: page.getByRole('button', { name: 'Save' }) })
    await editing.getByRole('textbox').fill(FOR_DIGIT)
    await shot(page, `${width}-guidance-editing`, width === 1280 ? editing : undefined)
    await editing.getByRole('button', { name: 'Save' }).click()
    await list.getByText(FOR_DIGIT, { exact: true }).waitFor()
    await list.locator('[data-testid="member-guidance-list-draft"]').fill('Temporary line')
    await list.locator('[data-testid="member-guidance-list-add"]').click()
    const temporary = list.locator('[data-testid="member-guidance-list-line"]').filter({ hasText: 'Temporary line' })
    await temporary.getByRole('button', { name: 'Remove' }).click()
    await temporary.waitFor({ state: 'detached' })
    check(`${width} px: Guidance adds a Czech line for every agent and one for Digit, changes one and removes one`)

    // The lines for every supervised member.
    const teamList = page.locator('[data-testid="supervised-guidance-list"]')
    await teamList.waitFor()
    if (await teamList.getByText(EVERY_CHILD).count() === 0) {
      await teamList.locator('[data-testid="supervised-guidance-list-draft"]').fill(EVERY_CHILD)
      await teamList.locator('[data-testid="supervised-guidance-list-add"]').click()
      await teamList.getByText(EVERY_CHILD).waitFor()
    }
    await guidance.scrollIntoViewIfNeeded()
    await shot(page, `${width}-guidance`, width === 1280 ? dialog : undefined)
    check(`${width} px: the lines for every supervised member are added beside the member's own`)

    // Hours: on, Sunday off, 20:00 to 02:00 past midnight; the zone is the device's.
    const hours = page.locator('[data-testid="member-agent-hours"]')
    await hours.scrollIntoViewIfNeeded()
    await hours.getByRole('switch').click()
    await hours.locator('[data-testid="member-agent-hours-day-sun"]').waitFor()
    await hours.locator('[data-testid="member-agent-hours-day-sun"]').click()
    await page.waitForFunction(() => document.querySelector('[data-testid="member-agent-hours-day-sun"]')
      ?.getAttribute('aria-pressed') === 'false')
    await hours.locator('[data-testid="member-agent-hours-start"]').fill('20:00')
    await hours.locator('[data-testid="member-agent-hours-end"]').fill('02:00')
    await hours.getByText('Runs past midnight into the next day.').waitFor()
    assert.equal(await hours.locator('select').inputValue(), 'Europe/Prague')
    await page.waitForTimeout(1500)
    const stored = await request(`/api/v1/identity/people/${seeded.childId}/agent-hours`, { token: ownerToken })
    assert.deepEqual(stored.hours, { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], start: '20:00', end: '02:00',
      timeZone: 'Europe/Prague' })
    await shot(page, `${width}-hours`, width === 1280 ? dialog : undefined)
    check(`${width} px: Hours turns on, takes a day off and runs past midnight in the device's zone`)

    // Agents they may use: tick Digit, see the summary, untick it.
    const allowed = page.locator('[data-testid="member-allowed-agents"]')
    await allowed.scrollIntoViewIfNeeded()
    await allowed.getByText('None ticked, so they can use every agent.').waitFor()
    await allowed.getByLabel('Digit').check()
    await allowed.getByText('They can use 1 agent and their Personal Assistant.').waitFor()
    await page.waitForTimeout(1500)
    assert.deepEqual((await request(`/api/v1/identity/people/${seeded.childId}/allowed-agents`, { token: ownerToken })).agentIds,
      [seeded.digitId])
    await shot(page, `${width}-allowed`, width === 1280 ? dialog : undefined)
    await allowed.getByLabel('Digit').uncheck()
    await allowed.getByText('None ticked, so they can use every agent.').waitFor()
    check(`${width} px: Agents they may use ticks Digit and unticks it`)

    // Hours off again, so the member's view below is not about hours.
    await hours.scrollIntoViewIfNeeded()
    await hours.getByRole('switch').click()
    await page.waitForTimeout(1500)
    assert.equal((await request(`/api/v1/identity/people/${seeded.childId}/agent-hours`, { token: ownerToken })).hours, null)
    assert.deepEqual(owner.errors, [])
    } catch (error) {
      await page.screenshot({ path: resolve(evidence, `${width}-failure.png`), fullPage: true }).catch(() => {})
      console.error('page errors:', owner.errors)
      console.error('draft:', await page.locator('[data-testid="member-guidance-list-draft"]').inputValue().catch(() => '?'))
      throw error
    }
    await owner.context.close()

    // As the member: told guidance exists, never shown it.
    const child = await open({ width, token: seeded.childToken })
    await goto(child.page, `/channels/${seeded.channelId}/threads/${seeded.threadId}`)
    const notice = child.page.locator('[data-testid="guidance-notice"]:visible').first()
    await notice.waitFor()
    assert.equal((await notice.textContent())?.trim(),
      'This team’s admins wrote guidance that agents here follow when they work for you.')
    await child.page.getByText('can u help with 3/4 + 1/8').first().waitFor()
    const body = await child.page.evaluate(() => document.body.innerText)
    for (const text of [CZECH, FOR_DIGIT, EVERY_CHILD]) assert.ok(!body.includes(text), `the member never sees: ${text}`)
    await shot(child.page, `${width}-member-notice`)
    assert.deepEqual(child.errors, [])
    await child.context.close()
    check(`${width} px: the member sees that guidance exists, and none of its text`)

    await cleanUp(seeded, ownerToken)
    await request(`/api/v1/identity/people/${seeded.childId}/supervision`, { body: { supervised: true, ageBand: '8-9' },
      method: 'PUT', token: ownerToken })
  }
} finally {
  if (seeded && ownerToken) await cleanUp(seeded, ownerToken).catch((error) => console.error(`clean-up failed: ${error.message}`))
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`member-rules: ${checks.length} checks passed; screenshots in ${evidence}`)

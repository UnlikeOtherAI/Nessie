// The supervised member's journey (`pnpm --filter @nessie/admin test:e2e:member-supervision`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It seeds, in the signed-in owner's team, a member with a conversation with
// an agent, a group of the owner, the member and the agent, a people-only
// conversation of the two, and something the agent remembered. Then at 1280
// and 390 px: Admin › People › the member › Supervision, the switch and the
// age, Read conversations, the reader's list, one conversation read-only and
// what the agent remembered; the notice in the group and in the member's own
// conversation; no notice in the people-only one; no Supervision for the
// owner's own row. It unmarks the member at the end. Screenshots go to
// MEMBER_SUPERVISION_EVIDENCE_DIR, outside the checkout.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = process.env.MEMBER_SUPERVISION_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set MEMBER_SUPERVISION_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'MEMBER_SUPERVISION_EVIDENCE_DIR must be outside the checkout')
assert.ok(databaseUrl(), 'Export DATABASE_URL for the local database first')
await mkdir(evidence, { recursive: true })

const OWNER = { displayName: 'Sarah Carter', email: 'family-local@example.test', password: 'family-local-password' }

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

/** A member with a conversation with an agent, a group, a people-only room and a memory. */
const seed = async (ownerToken) => {
  const me = await request('/api/auth/me', { token: ownerToken })
  const { organizationId, teamId } = me.context
  const suffix = randomUUID().slice(0, 8)
  const child = { displayName: 'Tom Carter', email: `tom-${suffix}@example.test`, password: `tom-${suffix}-password` }
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl() })
  // A previous run's member and rooms leave the team, so a rerun reads as a first run.
  const earlier = { email: { startsWith: 'tom-', endsWith: '@example.test' } }
  await prisma.channel.updateMany({
    where: { organizationId, deletedAt: null, members: { some: { user: earlier } } },
    data: { archivedAt: new Date(), deletedAt: new Date() },
  })
  await prisma.teamMember.deleteMany({ where: { teamId, user: earlier } })
  const created = await request('/api/v1/identity/users', { body: { ...child, role: 'member' }, method: 'POST', token: ownerToken })
  // The team's Digit from an earlier run, or a new one.
  const agent = await prisma.agent.findFirst({ where: { organizationId, teamId, name: 'Digit', deletedAt: null },
    select: { id: true } }) ?? await request('/api/v1/agents', {
    body: { name: 'Digit', speakingStyle: 'Patient and encouraging.',
      systemPrompt: 'You help with maths by asking for the next step.' },
    method: 'POST', token: ownerToken,
  })
  try {
    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId, userId: created.id } },
      create: { teamId, userId: created.id, role: 'member' }, update: {},
    })
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
    const at = (minutes) => new Date(Date.now() - (120 - minutes) * 60_000)
    const room = async ({ label, type, dmKey, members, withAgent, threadTitle }) => {
      const channel = await prisma.channel.create({ data: {
        label, type, dmKey: dmKey ?? null, slug: type === 'standard' ? `${label.toLowerCase().replace(/\W+/g, '-')}-${suffix}` : null,
        organizationId, projectId: team.projectId, teamId, visibility: 'private',
      } })
      await prisma.channelMember.createMany({ data: members.map((userId) => ({ channelId: channel.id, userId })) })
      if (withAgent) {
        await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id, createdAt: at(0) } })
      }
      const thread = await prisma.thread.create({ data: { channelId: channel.id, title: threadTitle ?? null,
        agentId: withAgent && type === 'dm' ? agent.id : null } })
      return { channelId: channel.id, threadId: thread.id }
    }
    const say = (threadId, content, minutes, from) => prisma.message.create({ data: {
      threadId, content, createdAt: at(minutes), role: from.agentId ? 'assistant' : 'user',
      userId: from.userId ?? null, agentId: from.agentId ?? null,
    } })
    const dm = await room({
      label: 'Digit', type: 'dm', members: [created.id], withAgent: true, threadTitle: 'Fractions homework',
      dmKey: [organizationId, teamId, created.id, 'agent', agent.id].join(':'),
    })
    await say(dm.threadId, 'can u just tell me what 3/4 + 1/8 is', 10, { userId: created.id })
    await say(dm.threadId, 'Let’s do it together. What do you need to make the bottom numbers the same?', 11, { agentId: agent.id })
    await say(dm.threadId, 'make them both 8?', 12, { userId: created.id })
    await say(dm.threadId, 'Yes. So what does 3/4 become in eighths?', 13, { agentId: agent.id })
    const group = await room({ label: 'Homework help', type: 'standard', members: [me.user.id, created.id],
      withAgent: true, threadTitle: null })
    await say(group.threadId, 'Digit, can you help Tom with his spelling list tonight?', 20, { userId: me.user.id })
    await say(group.threadId, 'Of course. Tom, send me the list when you’re ready.', 21, { agentId: agent.id })
    const people = await room({ label: 'Tom', type: 'dm', members: [me.user.id, created.id],
      dmKey: [organizationId, teamId, ...[me.user.id, created.id].sort()].join(':') })
    await say(people.threadId, 'Dinner at six', 30, { userId: me.user.id })
    await prisma.thought.create({ data: {
      content: 'Tom likes to work fractions out step by step and asks to check each step.',
      contentHash: `supervision-journey-${suffix}`, ownerId: agent.id, ownerType: 'agent',
      organizationId, projectId: team.projectId, teamId, channelId: dm.channelId, userId: created.id, createdAt: at(14),
    } })
    const session = await request('/api/auth/session', { body: { email: child.email, password: child.password }, method: 'POST' })
    return { childId: created.id, childToken: session.token, dm, group, people, ownerId: me.user.id }
  } finally {
    await prisma.$disconnect()
  }
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
let ownerToken
let seeded
try {
  ownerToken = await signInOwner(api)
  seeded = await seed(ownerToken)
  console.log(`member-supervision: member ${seeded.childId}`)

  const open = async ({ width, token }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 800 },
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
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const NOTICE = 'Admins of this team can read this conversation.'
  // The notices a person can see: the phone stack keeps the screen beneath mounted, inert and hidden from
  // assistive tech, so it is left out.
  const noticesOnScreen = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid="supervision-notice"]')]
    .filter((node) => !node.closest('[inert], [aria-hidden="true"], [hidden]')).map((node) => node.textContent?.trim()))

  for (const width of [1280, 390]) {
    const owner = await open({ width, token: ownerToken })
    const { page } = owner
    await goto(page, '/admin/people')
    const row = page.locator('[data-testid="local-people"]').getByText('Tom Carter', { exact: true })
    await row.waitFor()
    // The owner's own row offers no Supervision.
    await page.getByRole('button', { name: `More actions for ${OWNER.displayName}` }).count()
      .then(async (count) => {
        if (count === 0) return
        await page.getByRole('button', { name: `More actions for ${OWNER.displayName}` }).click()
        assert.equal(await page.getByRole('menuitem', { name: 'Supervision' }).count(), 0)
        await page.keyboard.press('Escape')
      })
    await page.getByRole('button', { name: 'More actions for Tom Carter' }).click()
    await page.getByRole('menuitem', { name: 'Supervision' }).click()
    const panel = page.locator('[data-testid="member-supervision"]')
    await panel.waitFor()
    if (width === 1280) {
      await shot(page, `${width}-supervision-off`)
      await panel.getByRole('switch').click()
    }
    await panel.locator('#member-supervision-age').waitFor()
    await panel.locator('#member-supervision-age').selectOption('8-9')
    await page.waitForFunction(() => document.querySelector('#member-supervision-age')?.value === '8-9')
    await page.waitForTimeout(1200)
    await shot(page, `${width}-supervision-on`)
    check(`${width} px: Admin › People › the member › Supervision marks them, with an age`)

    await panel.locator('[data-testid="member-supervision-read"]').click()
    const reader = page.locator('[data-testid="supervised-reader"]')
    await reader.waitFor()
    await reader.getByText('Fractions homework').first().waitFor()
    await reader.getByText('Homework help').first().waitFor()
    assert.equal(await reader.getByText('Dinner at six').count(), 0, 'a people-only room is not listed')
    await shot(page, `${width}-reader-list`)
    await reader.getByText('Fractions homework').first().click()
    await reader.getByText('can u just tell me what 3/4 + 1/8 is').waitFor()
    await reader.getByText('Read-only', { exact: true }).waitFor()
    assert.equal(await page.locator('[data-testid="supervised-reader-detail"] [contenteditable="true"]').count(), 0,
      'the reader has no composer')
    await shot(page, `${width}-reader-conversation`)
    if (width === 390) await reader.getByRole('button', { name: 'Conversations' }).click()
    await reader.getByText('What agents remembered').first().click()
    await reader.getByText('Tom likes to work fractions out step by step').waitFor()
    await shot(page, `${width}-reader-memories`)
    check(`${width} px: Read conversations lists the member's conversations with agents and reads one read-only`)

    await page.keyboard.press('Escape')
    await goto(page, `/channels/${seeded.group.channelId}/threads/${seeded.group.threadId}`)
    await page.locator('[data-testid="supervision-notice"]:visible').first().waitFor()
    assert.deepEqual(await noticesOnScreen(page), [NOTICE])
    await shot(page, `${width}-notice-group`)
    await goto(page, `/channels/${seeded.people.channelId}/threads/${seeded.people.threadId}`)
    await page.getByText('Dinner at six').first().waitFor()
    assert.deepEqual(await noticesOnScreen(page), [], 'a people-only room says nothing')
    check(`${width} px: the group shows the notice to everyone in it; a people-only room shows none`)
    assert.deepEqual(owner.errors, [])
    await owner.context.close()

    const child = await open({ width, token: seeded.childToken })
    await goto(child.page, `/channels/${seeded.dm.channelId}/threads/${seeded.dm.threadId}`)
    await child.page.locator('[data-testid="supervision-notice"]:visible').first().waitFor()
    assert.deepEqual(await noticesOnScreen(child.page), [NOTICE])
    await child.page.getByText('make them both 8?').first().waitFor()
    await shot(child.page, `${width}-notice-member`)
    assert.deepEqual(child.errors, [])
    await child.context.close()
    check(`${width} px: the member sees the notice in their own conversation with the agent`)
  }
} finally {
  if (seeded && ownerToken) {
    await request(`/api/v1/identity/people/${seeded.childId}/supervision`, {
      body: { supervised: false }, method: 'PUT', token: ownerToken,
    }).catch((error) => console.error(`unmark failed: ${error.message}`))
  }
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`member-supervision: ${checks.length} checks passed; screenshots in ${evidence}`)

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
// owner's own row. The member's own Personal Assistant: its conversation is
// made by the app's bootstrap and holds an exchange from before anyone marked
// the member. Just after the mark the reader lists nothing said before it; the
// member opens their own assistant, sees the notice before writing and writes;
// the supervisor reads that message there and never the earlier exchange. The
// fixture then dates the mark before its other conversations, which were
// seeded as already held. It unmarks the member at the end. Screenshots go to
// MEMBER_SUPERVISION_EVIDENCE_DIR, outside the checkout.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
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

// Said to his own assistant before he was marked: never readable by the team's admins.
const EARLIER_SECRET = 'can u keep a secret from my mum'
// Said to it after he was marked, in the browser, with the notice in front of him.
const NOW_SAID = 'pls help me with my maths homwork, its fractions again'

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
  const created = await request('/api/users', { body: { ...child, role: 'member' }, method: 'POST', token: ownerToken })
  // The team's Digit from an earlier run, or a new one.
  const agent = await prisma.agent.findFirst({ where: { organizationId, teamId, name: 'Digit', deletedAt: null },
    select: { id: true } }) ?? await request('/api/agents', {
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
    // Tom's own assistant conversation, as the app makes it (the bootstrap may refuse only its portrait
    // here, which has no image model), with one exchange from before anybody marked him.
    await fetch(`${API_URL}/api/personal-assistant/bootstrap`, {
      headers: { authorization: `Bearer ${session.token}` }, method: 'POST',
    }).then((response) => response.arrayBuffer())
    const own = await request('/api/personal-assistant', { token: session.token })
    const assistant = { channelId: own.channel.id, threadId: own.thread.id, agentId: own.agent.id }
    await prisma.agentBinding.updateMany({ where: { channelId: assistant.channelId }, data: { createdAt: at(-240) } })
    await say(assistant.threadId, EARLIER_SECRET, -180, { userId: created.id })
    await say(assistant.threadId, 'I can’t keep secrets from your mum, but I can help you talk to her.', -179,
      { agentId: assistant.agentId })
    return { childId: created.id, childToken: session.token, dm, group, people, assistant, ownerId: me.user.id,
      organizationId, teamId }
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

  const open = async ({ width, token, locale = 'en-GB' }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale, viewport: { width, height: width === 390 ? 844 : 800 },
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
    const openSupervision = async () => {
      await page.getByRole('button', { name: 'More actions for Tom Carter' }).click()
      await page.getByRole('menuitem', { name: 'Supervision' }).click()
      await page.locator('[data-testid="member-supervision"]').waitFor()
    }
    await openSupervision()
    const panel = page.locator('[data-testid="member-supervision"]')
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

    if (width === 1280) {
      // Marked just now: nothing he said before is listed, to his own assistant either.
      await panel.locator('[data-testid="member-supervision-read"]').click()
      const before = page.locator('[data-testid="supervised-reader"]')
      await before.waitFor()
      await page.waitForTimeout(2000)
      for (const text of ['Fractions homework', 'Homework help', 'Personal Assistant', EARLIER_SECRET]) {
        assert.equal(await before.getByText(text).count(), 0, `${text}: said before the mark`)
      }
      await shot(page, `${width}-reader-before-the-mark`)
      check('1280 px: just after the mark, nothing said before it is listed, his own assistant included')

      // Tom opens his own assistant: the notice is there before he writes, and he writes.
      const tom = await open({ width, token: seeded.childToken })
      await goto(tom.page, `/channels/${seeded.assistant.channelId}/threads/${seeded.assistant.threadId}`)
      await tom.page.locator('[data-testid="supervision-notice"]:visible').first().waitFor()
      assert.deepEqual(await noticesOnScreen(tom.page), [NOTICE])
      await shot(tom.page, `${width}-assistant-notice-before-writing`)
      const editor = tom.page.locator('form.admin-compose:visible [contenteditable="true"]').last()
      await editor.waitFor()
      // Sent only when the server took it: a re-render can drop what was typed, and the
      // composer's own text would otherwise pass for the message.
      let sent = false
      for (let attempt = 0; attempt < 3 && !sent; attempt += 1) {
        await editor.click()
        await editor.press('ControlOrMeta+A')
        await editor.press('Backspace')
        await editor.pressSequentially(NOW_SAID)
        if (!(await editor.innerText()).includes(NOW_SAID)) continue
        const answer = tom.page.waitForResponse((response) => response.request().method() === 'POST'
          && /\/messages$/.test(new URL(response.url()).pathname), { timeout: 15_000 }).catch(() => null)
        await editor.press('Enter')
        sent = (await answer)?.ok() === true
      }
      assert.ok(sent, 'the message was sent')
      await tom.page.locator('[data-message-id]').filter({ hasText: NOW_SAID }).first().waitFor()
        .catch(() => tom.page.getByText(NOW_SAID).first().waitFor())
      assert.deepEqual(tom.errors, [])
      await tom.context.close()
      check('1280 px: the member sees the notice in their own assistant conversation before writing, and writes')

      // What he said waits until its run has finished with it; here no model answers, so the run fails.
      const readNow = async () => (await request(
        `/api/people/${seeded.childId}/supervision/conversations/${seeded.assistant.threadId}/messages`,
        { token: ownerToken })).map((message) => message.content)
      for (let attempt = 0; attempt < 150 && !(await readNow()).includes(NOW_SAID); attempt += 1) {
        await new Promise((done) => { setTimeout(done, 1000) })
      }
      assert.ok((await readNow()).includes(NOW_SAID), 'released once its run finished')
      assert.equal((await readNow()).includes(EARLIER_SECRET), false)

      // The fixture's other conversations were seeded as already held: date the mark before them.
      const prisma = new PrismaClient({ datasourceUrl: databaseUrl() })
      try {
        const since = new Date(Date.now() - 125 * 60_000).toISOString()
        await prisma.$executeRaw`UPDATE scoped_settings
          SET value = jsonb_set(value, ARRAY[${seeded.teamId}::text, 'since'], to_jsonb(${since}::text))
          WHERE organization_id = ${seeded.organizationId}::uuid AND user_id = ${seeded.childId}::uuid
            AND key = 'member.supervision'`
      } finally {
        await prisma.$disconnect()
      }
      await goto(page, '/admin/people')
      await openSupervision()
    }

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
    // His own assistant is one of the conversations, named as stored, from the mark on.
    if (width === 390) await reader.getByRole('button', { name: 'Conversations' }).click()
    await reader.getByText(/With Personal Assistant/).first().click()
    await reader.getByText(NOW_SAID).first().waitFor()
    assert.equal(await reader.getByText(EARLIER_SECRET).count(), 0, 'what he said before the mark stays private')
    await shot(page, `${width}-reader-assistant`)
    check(`${width} px: the reader holds the member's own assistant conversation, from the mark on`)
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
    await goto(child.page, `/channels/${seeded.assistant.channelId}/threads/${seeded.assistant.threadId}`)
    await child.page.getByText(NOW_SAID).first().waitFor()
    await child.page.locator('[data-testid="supervision-notice"]:visible').first().waitFor()
    assert.deepEqual(await noticesOnScreen(child.page), [NOTICE])
    await shot(child.page, `${width}-notice-assistant`)
    assert.deepEqual(child.errors, [])
    await child.context.close()
    check(`${width} px: the member sees the notice in their own conversation with the agent`)
  }

  // ── Czech: the reader opens the assistant conversation where an alert would, and the member is told ──
  const cs = JSON.parse(readFileSync(resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', 'cs', 'settings.json'), 'utf8'))
  const language = (value) => Promise.all([ownerToken, seeded.childToken].map((token) => request('/api/auth/me/preferences',
    { body: { language: value }, method: 'PATCH', token })))
  await language('cs')
  try {
    for (const width of [1280, 390]) {
      const owner = await open({ width, token: ownerToken, locale: 'cs' })
      await goto(owner.page, `/admin/people/${seeded.childId}/conversations?conversation=${seeded.assistant.threadId}`)
      const reader = owner.page.locator('[data-testid="supervised-reader"]')
      await reader.waitFor()
      await reader.getByText(NOW_SAID).first().waitFor()
      assert.equal(await reader.getByText(EARLIER_SECRET).count(), 0)
      await shot(owner.page, `${width}-cs-reader-assistant`)
      assert.deepEqual(owner.errors, [])
      await owner.context.close()
      const tom = await open({ width, token: seeded.childToken, locale: 'cs' })
      await goto(tom.page, `/channels/${seeded.assistant.channelId}/threads/${seeded.assistant.threadId}`)
      await tom.page.locator('[data-testid="supervision-notice"]:visible').first().waitFor()
      assert.deepEqual(await noticesOnScreen(tom.page), [cs.supervision.notice])
      await shot(tom.page, `${width}-cs-notice-assistant`)
      assert.deepEqual(tom.errors, [])
      await tom.context.close()
    }
    check('1280 and 390 px in Czech: the reader opens the assistant conversation, and the member is told there')
  } finally {
    await language('en-GB')
  }
} finally {
  if (seeded && ownerToken) {
    await request(`/api/people/${seeded.childId}/supervision`, {
      body: { supervised: false }, method: 'PUT', token: ownerToken,
    }).catch((error) => console.error(`unmark failed: ${error.message}`))
  }
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`member-supervision: ${checks.length} checks passed; screenshots in ${evidence}`)

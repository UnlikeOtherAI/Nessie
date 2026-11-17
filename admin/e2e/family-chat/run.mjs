// Family Chat's journey (`pnpm --filter @nessie/admin test:e2e:family-chat`).
// Headless, against a real local API and admin on this worktree's ports
// (started here, or reused when they already answer).
//
// It makes the signed-in local team a family (which gives it its starting
// set), checks the family chat and the two lists exist, adds two people to
// the family, then at 1280 px reads the family chat, sends a message, starts a
// one-to-one chat and a group chat, renames the group and leaves it; at 390 px
// it checks the list and a chat are separate screens and that New chat is a
// screen of its own. Screenshots go to FAMILY_CHAT_EVIDENCE_DIR, outside the
// checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily } from '../family-shell/local-family.mjs'

const evidence = process.env.FAMILY_CHAT_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_CHAT_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_CHAT_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const request = async (path, token, { body, method = 'GET' } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const pages = []
try {
  const family = await prepareLocalFamily(api)
  console.log(`family-chat: team ${family.teamId} (${family.origin})`)

  // The starting set: the family chat (the team's main room, everyone in it)
  // and the two lists on the family's own project.
  const channels = await request('/api/channels', family.token)
  const main = channels.filter((channel) => channel.type === 'standard' && channel.visibility === 'public'
    && !channel.systemChannelType).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  assert.ok(main?.topic, 'the family chat carries the family\'s name')
  assert.equal(main.viewerIsMember, true)
  const boards = await request(`/api/projects/${main.projectId}/boards`, family.token)
  const listNames = boards.map((board) => board.name)
  assert.ok(listNames.includes('Shopping') && listNames.includes('To do'), listNames.join(', '))
  check('a new local family has its family chat and its Shopping and To do lists')

  // Two more people in the family, so there is someone to chat with: the
  // ones an earlier run added, or new ones.
  const suffix = randomUUID().slice(0, 8)
  const directory = await request('/api/users', family.token)
  for (const name of ['Dan Carter', 'Tom Carter']) {
    if (directory.some((user) => user.displayName === name && !user.deactivatedAt)) continue
    await request('/api/users', family.token, { body: {
      displayName: name, email: `${name.split(' ')[0].toLowerCase()}-${suffix}@example.test`,
      password: `family-chat-${suffix}`, role: 'member',
    }, method: 'POST' })
  }

  const open = async (width, language = 'en-GB') => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 800 },
    })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), family.token)
    // A Czech reader is the same person's answer with that one fact changed.
    await context.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      if (json?.data?.user) json.data.user.preferences = { ...json.data.user.preferences, language }
      await route.fulfill({ json, response })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    pages.push(page)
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
  const rows = (page) => page.locator('.family-chat-row')
  const rowNames = (page) => rows(page).evaluateAll((nodes) => nodes.map((node) =>
    node.querySelector('.family-chat-row-text b')?.textContent?.trim() ?? ''))
  const composer = (page) => page.locator('.family-chat-conversation [contenteditable="true"], .family-chat-conversation textarea').first()
  const send = async (page, text) => {
    await composer(page).click()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    await page.locator('.family-chat-conversation').getByText(text, { exact: true }).first().waitFor()
  }
  const chatTitle = (page) => page.locator('.family-chat-conversation header').first()
  const startChat = async (page, names, name) => {
    await page.getByRole('button', { name: 'New chat' }).first().click()
    await page.waitForURL(`${ADMIN_URL}/family/chat/new`)
    for (const person of names) await page.locator('.family-chat-choice', { hasText: person }).click()
    if (name) await page.getByPlaceholder('Football weekend').fill(name)
    await page.getByRole('button', { name: 'Start chat' }).click()
    await page.waitForURL((url) => /\/family\/chat\/(?!new)[^/]+$/.test(url.pathname))
  }

  // ── 1280 px: the list and the open chat side by side ──
  {
    const { context, errors, page } = await open(1280)
    await goto(page, '/family/chat')
    await page.waitForURL(`${ADMIN_URL}/family/chat/${main.id}`)
    await chatTitle(page).getByText(main.topic).first().waitFor()
    assert.equal((await rowNames(page))[0], main.topic, 'the family chat is first')
    await send(page, 'Who can pick Ella up from swimming at 5?')
    await shot(page, '1280-family-chat')
    check('1280 px: the list and the family chat side by side; a message sends')

    await page.getByRole('button', { name: 'New chat' }).first().click()
    await page.waitForURL(`${ADMIN_URL}/family/chat/new`)
    await page.getByRole('dialog').waitFor()
    await page.locator('.family-chat-choice', { hasText: 'Dan Carter' }).click()
    await page.locator('.family-chat-choice', { hasText: 'Tom Carter' }).click()
    await page.getByPlaceholder('Football weekend').waitFor()
    await shot(page, '1280-new-chat')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.waitForURL((url) => !url.pathname.endsWith('/new'))

    await startChat(page, ['Dan Carter'])
    await chatTitle(page).getByText('Dan Carter').first().waitFor()
    await send(page, 'See you at 6')
    check('1280 px: New chat with one person opens the one-to-one chat')

    await startChat(page, ['Dan Carter', 'Tom Carter'], 'Football weekend')
    await chatTitle(page).getByText('Football weekend').first().waitFor()
    await send(page, 'Kick-off is at 10')
    const groupUrl = page.url()
    assert.deepEqual((await rowNames(page)).slice(0, 2), [main.topic, 'Football weekend'], 'newest after the family chat')
    await shot(page, '1280-group-chat')
    check('1280 px: New chat with two people makes a named group chat, listed after the family chat')

    await chatTitle(page).getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Add people' }).click()
    await page.getByRole('dialog').getByText('Everyone in the family is already in this chat.').waitFor()
    await shot(page, '1280-add-people')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    await chatTitle(page).getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const field = page.getByRole('dialog').getByRole('textbox')
    await field.fill('Summer holiday')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await chatTitle(page).getByText('Summer holiday').first().waitFor()
    await rows(page).filter({ hasText: 'Summer holiday' }).first().waitFor()
    check('1280 px: anyone in a group chat can rename it')

    await chatTitle(page).getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name: 'Leave' }).click()
    await page.getByRole('button', { name: 'Leave chat' }).click()
    await page.waitForURL((url) => url.href !== groupUrl && !url.pathname.endsWith('/new'))
    await page.waitForFunction(() => ![...document.querySelectorAll('.family-chat-row b')]
      .some((node) => node.textContent?.trim() === 'Summer holiday'))
    check('1280 px: leaving a group chat takes it off the list')

    await goto(page, `/family/chat/${main.id}`)
    assert.equal(await chatTitle(page).getByRole('button', { name: 'Chat options' }).count(), 0,
      'the family chat cannot be left')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── 390 px: the list and a chat are separate screens ──
  {
    const { context, errors, page } = await open(390)
    await goto(page, '/family/chat')
    await rows(page).first().waitFor()
    assert.equal(await page.locator('.family-chat-conversation').count(), 0, 'the list stands alone on a phone')
    await shot(page, '390-chat-list')
    await rows(page).first().click()
    await page.waitForURL(`${ADMIN_URL}/family/chat/${main.id}`)
    await composer(page).waitFor()
    // Once the push settles, the chat is what stands at the screen's left edge.
    await page.waitForFunction(() => Boolean(document.elementFromPoint(8, 300)?.closest('.family-chat-conversation')))
    await shot(page, '390-family-chat')
    await page.goBack()
    await page.waitForURL(`${ADMIN_URL}/family/chat`)
    await rows(page).first().waitFor()
    await page.getByRole('button', { name: 'New chat' }).first().click()
    await page.waitForURL(`${ADMIN_URL}/family/chat/new`)
    await page.locator('.family-chat-choice').first().waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0, 'New chat is a screen on a phone')
    await shot(page, '390-new-chat')
    check('390 px: the list, a chat and New chat are separate screens, and Back returns to the list')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── A Czech reader ──
  {
    const { context, errors, page } = await open(390, 'cs')
    await goto(page, '/family/chat')
    await page.getByRole('button', { name: 'Nový chat' }).first().waitFor()
    await shot(page, '390-czech-chat-list')
    assert.deepEqual(errors, [])
    await context.close()
    check('390 px: a Czech reader gets the Czech words')
  }

} catch (error) {
  // The screen as it stood when a check failed, beside the evidence.
  const page = pages.findLast((candidate) => !candidate.isClosed())
  if (page) {
    console.error(`family-chat: failed at ${page.url()}`)
    await page.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-chat: ${checks.length} checks passed; screenshots in ${evidence}`)

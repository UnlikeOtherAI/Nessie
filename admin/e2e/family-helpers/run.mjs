// The family Helpers journey (`pnpm --filter @nessie/admin test:e2e:family-helpers`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family (../family-shell/local-family.mjs),
// removes helpers an earlier run added, and publishes the helpers' skills
// (publish-helper-skills.mjs). Then a parent, at 1280 and 390 px, sees their own
// Nessie first, opens Add a helper, adds a helper, sees it under Your helpers,
// renames it, opens its chat (the server's one-to-one conversation, shown in
// Chat), and removes a second helper after the question. An ordinary member
// sees the helpers, Chat and Add but no Rename or Remove; a Czech reader gets
// the Czech page. Screenshots go to FAMILY_HELPERS_EVIDENCE_DIR, outside the
// checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily } from '../family-shell/local-family.mjs'
import { publishHelperSkills } from './publish-helper-skills.mjs'

const evidence = process.env.FAMILY_HELPERS_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_HELPERS_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_HELPERS_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const catalog = (locale) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, 'family-helpers.json'), 'utf8'))
const en = catalog('en-GB')
const cs = catalog('cs')
const FAMILY_KEYS = ['digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip', 'atlas']

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  const family = await prepareLocalFamily(api)
  console.log(`family-helpers: team ${family.teamId} (${family.origin})`)
  const request = async (path, method = 'GET') => {
    const response = await fetch(`${API_URL}${path}`, {
      headers: { authorization: `Bearer ${family.token}` }, method,
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
    return text ? JSON.parse(text).data : null
  }
  // A clean shelf: every family helper an earlier run added goes.
  for (const recruit of (await request('/api/v1/agents/recruits')).recruits) {
    if (recruit.hiredAgentId) await request(`/api/v1/agents/${recruit.hiredAgentId}?deleteDocuments=true`, 'DELETE')
  }
  const listed = (await request('/api/v1/agents/recruits')).recruits.map((recruit) => recruit.key)
  assert.deepEqual(listed, FAMILY_KEYS, 'a family is offered the family helpers, and not the work recruit')
  check('the family shelf lists the nine helpers and no work recruit')

  const open = async ({ width, as = 'parent', language }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 844 },
    })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), family.token)
    // A member's and a Czech reader's view is the parent's `/me` with that one fact changed.
    await context.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      if (json?.data?.user) {
        if (as === 'member') json.data.user.roleIds = ['member']
        json.data.user.preferences = { ...json.data.user.preferences, language: language ?? 'en-GB' }
      }
      await route.fulfill({ json, response })
    })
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
  const expectTitle = (page, title) => page.waitForFunction((expected) => [...document.querySelectorAll('h1')]
    .some((node) => node.offsetParent !== null && node.textContent?.trim() === expected), title)
  // A dialog fades in and out; a screenshot waits until no finite animation is still running.
  const settled = (page) => page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running'
      || animation.effect?.getComputedTiming().iterations === Infinity))
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    // A picture further down the page loads once somebody scrolls to it.
    await page.waitForFunction(() => [...document.querySelectorAll('.family-helper-card img')]
      .filter((image) => {
        const { bottom, top } = image.getBoundingClientRect()
        return bottom > 0 && top < window.innerHeight
      })
      .every((image) => image.complete))
    await settled(page)
    await page.screenshot({ fullPage: false, path: resolve(evidence, `${name}.png`) })
  }
  const cardNames = (page, list) => page.locator(`ul[aria-label="${list}"] .family-helper-card-name`).allTextContents()
  const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

  // Before a superuser publishes their methods, the helpers are not ready to add.
  {
    const { context, page } = await open({ width: 1280 })
    await goto(page, '/family/helpers?tab=add')
    await expectTitle(page, en.title)
    const before = await request('/api/v1/agents/recruits')
    if (before.recruits.every((recruit) => !recruit.available)) {
      await page.locator('.family-helper-note', { hasText: en.store.notReady }).first().waitFor()
      assert.equal(await page.locator('[data-testid^="family-helper-add-"]').count(), 0)
      await shot(page, '1280-add-not-ready')
      check('a helper whose method is not published says it is not ready, with no Add')
    }
    await context.close()
  }
  const published = await publishHelperSkills()
  console.log(`family-helpers: published ${published.length ? published.join(', ') : 'nothing new'}`)

  for (const width of [1280, 390]) {
    const phone = width === 390
    const { context, errors, page } = await open({ width })
    await goto(page, '/family/helpers')
    await expectTitle(page, en.title)
    await page.getByTestId('family-helper-nessie').waitFor()
    assert.equal((await cardNames(page, en.tabs.mine))[0], 'Nessie', 'the person\'s own Nessie is first')
    assert.ok(await noSideScroll(page), `${width}: no sideways scroll`)
    await shot(page, `${width}-your-helpers-before`)

    await page.getByTestId('family-helpers-tab-add').click()
    await page.waitForURL(/tab=add/)
    const adding = phone ? 'lingo' : 'digit'
    const removing = phone ? 'sage' : 'atom'
    await page.getByTestId(`family-helper-offer-${adding}`).waitFor()
    const offered = (await cardNames(page, en.tabs.add))
    assert.equal(offered.length, FAMILY_KEYS.length - (phone ? 1 : 0), 'every helper not yet added is offered')
    assert.ok(await noSideScroll(page), `${width}: the store does not scroll sideways`)
    await shot(page, `${width}-add-a-helper`)

    for (const key of [adding, removing]) {
      await page.getByTestId('family-helpers-tab-add').click()
      await page.getByTestId(`family-helper-add-${key}`).click()
      await page.getByTestId(`family-helper-${key}`).waitFor()
    }
    assert.ok(!(await page.url()).includes('tab=add'), 'adding returns to Your helpers')
    check(`${width} px: a parent adds helpers from Add a helper and sees them under Your helpers`)

    const hired = Object.fromEntries((await request('/api/v1/agents/recruits')).recruits
      .filter((recruit) => recruit.hiredAgentId).map((recruit) => [recruit.key, recruit.hiredAgentId]))
    const newName = phone ? 'Lingvo' : 'Dotty'
    await page.getByTestId(`family-helper-rename-${hired[adding]}`).click()
    const input = page.getByTestId('family-helper-rename-input')
    await input.fill(newName)
    await shot(page, `${width}-rename`)
    await page.getByTestId('family-helper-rename-save').click()
    await page.locator(`[data-testid="family-helper-${adding}"] .family-helper-card-name`, { hasText: newName })
      .waitFor()
    check(`${width} px: a parent renames a helper and its card shows the new name`)

    await page.getByTestId(`family-helper-remove-${hired[removing]}`).click()
    await page.getByRole('dialog').waitFor()
    await shot(page, `${width}-remove-question`)
    await page.getByRole('dialog').getByRole('button', { name: en.remove.confirm }).click()
    await page.getByTestId(`family-helper-${removing}`).waitFor({ state: 'detached' })
    check(`${width} px: Remove asks first, then the helper goes`)
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await shot(page, `${width}-your-helpers-after`)

    const opened = page.waitForResponse((response) => response.url().endsWith('/api/v1/messaging/channels/conversations')
      && response.request().method() === 'POST')
    await page.getByTestId(`family-helper-chat-${hired[adding]}`).click()
    const response = await opened
    assert.equal(response.ok(), true, 'the one-to-one conversation opens')
    const channel = (await response.json()).data
    await page.waitForURL(`${ADMIN_URL}/family/chat/${channel.id}`)
    check(`${width} px: Chat opens the person's conversation with the helper, in Chat`)

    await goto(page, '/family/helpers')
    await page.getByTestId('family-helper-chat-nessie').click()
    await page.waitForURL(/\/family\/chat\/[^/?]+$/)
    check(`${width} px: Chat on Nessie opens the person's own assistant`)
    assert.deepEqual(errors, [])
    await context.close()

    const member = await open({ width, as: 'member' })
    await goto(member.page, '/family/helpers')
    await member.page.getByTestId(`family-helper-${adding}`).waitFor()
    assert.equal(await member.page.locator('[data-testid^="family-helper-rename-"]').count(), 0)
    assert.equal(await member.page.locator('[data-testid^="family-helper-remove-"]').count(), 0)
    assert.equal(await member.page.getByTestId(`family-helper-chat-${hired[adding]}`).count(), 1)
    await shot(member.page, `${width}-member-your-helpers`)
    // A grown-up adds a helper, as any member of a work team may; only a child does not.
    await member.page.getByTestId('family-helpers-tab-add').click()
    await member.page.locator('[data-testid^="family-helper-add-"]').first().waitFor()
    assert.equal(await member.page.getByTestId('family-helpers-parents-only').count(), 0)
    await shot(member.page, `${width}-member-add-a-helper`)
    assert.deepEqual(member.errors, [])
    await member.context.close()
    check(`${width} px: an ordinary member sees the helpers, Chat and Add, and cannot rename or remove`)
  }

  const czech = await open({ width: 390, language: 'cs' })
  await goto(czech.page, '/family/helpers?tab=add')
  await expectTitle(czech.page, cs.title)
  await czech.page.getByText(cs.helper.basil.job).waitFor()
  await shot(czech.page, '390-czech-add-a-helper')
  assert.deepEqual(czech.errors, [])
  await czech.context.close()
  check('390 px: a Czech reader gets the Czech page')
} finally {
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-helpers: ${checks.length} checks passed; screenshots in ${evidence}`)

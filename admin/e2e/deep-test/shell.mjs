import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { clickBackTo, gotoPath } from '../navigation/lib/page.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The DeepTest pages in the real admin, signed in on a seeded team, at 1280 and
 * 390 px: Dev's own menu row, the routed pages, the example projects among the
 * real ones in the Projects menu, Back, and a reload. `run.mjs` covers every
 * state of the screens over the fixture; this walks the doorways a fixture
 * cannot have. It needs `DATABASE_URL` (`shell-with-database.mjs` starts a
 * disposable PostgreSQL and passes one). Pictures go to
 * `~/.nessie/testing/deep-test-shell`, or to `DEEP_TEST_SHELL_SHOTS`.
 */
const output = process.env.DEEP_TEST_SHELL_SHOTS?.trim() || resolve(homedir(), '.nessie/testing/deep-test-shell')
const HOME = '/dev/deeptest'
const PAYMENTS = '/projects/security/payments'
const FINDING = 'Order lookup does not check who is asking'

const walk = async (browser, seed, name) => {
  const context = await openViewportContext(browser, { name, token: seed.token })
  const { errors, page } = await context.newPage()
  // An earlier page can stay mounted under the one on top, so a control is the visible one that was drawn last.
  const seen = (testId) => page.locator(`[data-testid="${testId}"]`).filter({ visible: true }).last()
  const at = (path) => page.waitForURL((url) => url.pathname === path, { timeout: 60_000 })
  const text = (words) => page.getByText(words, { exact: true }).filter({ visible: true }).first()
  // Nothing of DeepTest may reach past the screen's edge: on a phone that cuts the page off at the right.
  const fits = async (frame) => {
    const measure = () => page.evaluate(() => {
      const edge = document.documentElement.clientWidth + 1
      return [...document.querySelectorAll('[data-testid^="deep-test"]')]
        .filter((element) => element.getBoundingClientRect().right > edge)
        .map((element) => element.getAttribute('data-testid'))
    })
    // A dev server that meets a new dependency reloads the page once; the measure is then taken on the reloaded page.
    const past = await measure().catch(async () => {
      await page.waitForLoadState('load')
      await page.waitForTimeout(3000)
      return measure()
    })
    assert.deepEqual(past, [], `${name}: ${frame} fits the screen's width`)
  }
  const picture = async (frame) => {
    await page.waitForTimeout(500)
    await page.screenshot({ animations: 'disabled', path: resolve(output, `${frame}-${name}.png`) })
    await fits(frame)
  }
  // A narrow header moves an action that is not its pinned one into More: the action is then a row of that menu.
  const press = async (label) => {
    const button = page.getByRole('button', { name: label }).filter({ visible: true })
    if (await button.count() > 0) return button.last().click()
    // The header's own More, not the tab bar's.
    await page.locator('button[title^="More page actions"]').filter({ visible: true }).last().click()
    return page.getByRole('menuitem', { name: label }).filter({ visible: true }).last().click()
  }
  // A phone's header holds Back and the team switcher before the title: neither may be drawn over the title.
  const titleClear = async (frame) => {
    const over = await page.evaluate(() => {
      const shown = (node) => node.getClientRects().length > 0
      const row = [...document.querySelectorAll('.page-header-row')].filter(shown).at(-1)
      const title = row ? [...row.querySelectorAll('h1, h2, h3')].find(shown) : null
      if (!row || !title) return 'no title in the header'
      const marks = [...row.querySelectorAll('.page-header-leading :is(svg, img)')].filter(shown)
      const reach = Math.max(0, ...marks.map((node) => node.getBoundingClientRect().right))
      const start = title.getBoundingClientRect().left
      return reach > start + 1 ? `${Math.round(reach - start)} px over the title` : null
    })
    assert.equal(over, null, `${name}: ${frame}: the header's leading controls are clear of the title`)
  }
  // The header's Help doorway opens the shell's rail beside the page; its Help tab holds this page's help.
  const helpOpens = async () => {
    const rail = page.getByTestId('help-rail').filter({ visible: true }).last()
    await page.locator('.page-header-row').getByRole('button', { exact: true, name: 'Assistant' })
      .filter({ visible: true }).last().click({ timeout: 30_000 })
    await page.locator('#site-agent-global-help-tab-help').click({ timeout: 30_000 })
    await rail.getByText('What DeepTest does').waitFor({ timeout: 30_000 })
    await page.screenshot({ animations: 'disabled', path: resolve(output, `01-help-${name}.png`) })
    await rail.getByRole('button', { name: 'Hide help' }).click()
    await rail.waitFor({ state: 'hidden', timeout: 15_000 })
    return true
  }
  const show = (scene) => seen('deep-test-preview-scene').selectOption(scene)
  const absent = async (testId, message) => assert.equal(await seen(testId).count(), 0, `${name}: ${message}`)
  try {
    // Dev lists DeepTest, and the row opens its welcome page for somebody new.
    await gotoPath(page, '/dev')
    await seen('dev-deeptest').click({ timeout: 120_000 })
    await at(HOME)
    await seen('deep-test-verify').waitFor({ timeout: 120_000 })
    await seen('deep-test-preview-notice').waitFor()
    await absent('deep-test-sign', 'signing waits for the identity check')
    // Judged at the end, so a rail that stays blank still leaves the pictures of every state.
    const helpShown = name !== 'desktop' || await helpOpens().catch((error) => { console.error(error); return false })
    await picture('01-welcome')

    // The example report and one of its findings open without access, and Back returns step by step.
    await seen('deep-test-example-link').click()
    await at(`${HOME}/example`)
    await seen('deep-test-example-notice').waitFor()
    await picture('02-example')
    await page.getByRole('button', { name: `Open ${FINDING}` }).filter({ visible: true }).last().click()
    await at(`${HOME}/example/findings/order-lookup`)
    await seen('deep-test-finding').waitFor()
    await clickBackTo(page, 'Back to the example report')
    await at(`${HOME}/example`)
    await clickBackTo(page, 'Back to DeepTest')
    await at(HOME)

    // Step 1 answers by itself; step 2 is the agreement on its own page and returns here signed.
    await seen('deep-test-verify').click()
    await seen('deep-test-identity-checking').waitFor()
    await seen('deep-test-sign').waitFor({ timeout: 15_000 })
    await seen('deep-test-sign').click()
    await at(`${HOME}/agreement`)
    const submit = seen('deep-test-sign-submit')
    await submit.waitFor()
    assert.equal(await submit.isDisabled(), true, `${name}: signing needs a role and both declarations`)
    await picture('03-agreement')
    await page.getByLabel('Your role at Northwind Labs').filter({ visible: true }).last().fill('Head of Engineering')
    const form = seen('deep-test-sign-form')
    for (const box of await form.getByRole('checkbox').all()) await box.check()
    await submit.click()
    await at(HOME)
    await seen('deep-test-home').waitFor()
    await picture('04-home-empty')

    // Step 3: a repository on another Git server becomes a project, and its page opens among the projects.
    // The header's button: on a phone it is the plus alone and keeps its name.
    await page.getByRole('button', { name: 'New project' }).filter({ visible: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Another Git server').check()
    await dialog.getByLabel('Repository address').fill('https://git.northwind.example/platform/ledger-core.git')
    await dialog.getByLabel('Read-only access token').fill('example-read-only-token')
    await dialog.getByRole('button', { name: 'Continue' }).click()
    await dialog.getByRole('checkbox').check()
    await dialog.getByTestId('deep-test-new-permission-next').click()
    assert.equal(await dialog.getByLabel('Project name').inputValue(), 'Ledger core')
    await dialog.getByLabel('People who can open it').fill('Tom Hale')
    await dialog.getByRole('button', { name: /^Tom Hale/ }).click()
    await dialog.getByTestId('deep-test-new-create').click()
    await dialog.getByTestId('deep-test-new-ready').waitFor()
    await picture('05-project-created')
    await dialog.getByTestId('deep-test-new-ready').getByRole('button', { name: 'Open the project' }).click()
    await page.waitForURL((url) => url.pathname.startsWith('/projects/security/preview-'), { timeout: 60_000 })
    await seen('deep-test-review-progress').waitFor()
    await seen('deep-test-preview-notice').waitFor()
    const created = new URL(page.url()).pathname
    await picture('06-new-project')

    // What the reader did is kept for this tab: a reload shows the same project, not the welcome page.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await seen('deep-test-review-progress').waitFor({ timeout: 120_000 })
    assert.equal(new URL(page.url()).pathname, created, `${name}: the project is still there after a reload`)

    // Access shows the reader and invitee in the project that survived the reload.
    await gotoPath(page, HOME)
    await seen('deep-test-home').getByRole('tab', { name: /^Access/ }).click()
    const access = seen('deep-test-access')
    await access.getByText('People in security projects', { exact: true }).first().scrollIntoViewIfNeeded()
    await picture('06-access-people')
    await access.getByText('Tom Hale', { exact: true }).waitFor()
    await access.getByText('Not verified yet', { exact: true }).waitFor()
    assert.equal(await access.getByText('Ledger core', { exact: true }).count(), 2, `${name}: both people share the project`)
    assert.equal(await access.getByText(/Checkout API|Payments service|Mobile gateway/).count(), 0,
      `${name}: Access names only the project in the current preview`)
    await seen('deep-test-home').getByRole('tab', { name: /^Projects/ }).click()

    // The Projects menu lists the security projects with the team's own project, each under the warning triangle.
    // The reader's own project already counts as "with projects"; passing through another state loads the example ones.
    await show('ready')
    await text('No security projects yet').waitFor()
    await seen('deep-test-home').getByRole('tab', { name: /^Access/ }).click()
    await access.waitFor()
    assert.equal(await access.getByText('People in security projects', { exact: true }).count(), 0,
      `${name}: Access hides the people list until there is a project`)
    await seen('deep-test-home').getByRole('tab', { name: /^Projects/ }).click()
    await show('working')
    await text('Checkout API').waitFor()
    await picture('07-home-projects')
    await gotoPath(page, '/projects')
    await seen('security-project-payments').waitFor({ timeout: 120_000 })
    await page.getByText(seed.project.name, { exact: true }).filter({ visible: true }).first().waitFor()
    await picture('08-projects-menu')
    await seen('security-project-payments').click()
    await at(PAYMENTS)
    const finding = page.getByRole('button', { name: `Open ${FINDING}` }).filter({ visible: true }).last()
    await finding.waitFor({ timeout: 120_000 })
    // A phone's header has no room for the warning triangle, so the page's first line carries it with the name.
    if (name === 'phone') await seen('deep-test-project-line').getByText('Payments service', { exact: true }).waitFor()
    else await absent('deep-test-project-line', 'the header carries the triangle beside a sidebar')
    await picture('09-project')
    if (name === 'phone') await titleClear('09-project')

    // A finding opens on its own page; its ticket is where the preview stops, and Back returns to the project.
    await finding.click()
    await at(`${PAYMENTS}/findings/order-lookup`)
    await seen('deep-test-finding').waitFor()
    await picture('10-finding')
    await press('Open ticket PAY-41')
    await page.getByText('The preview stops here').first().waitFor()
    await clickBackTo(page, 'Back to the project')
    await at(PAYMENTS)

    // A colleague who is not verified sees that the project exists, locked, and nothing in it.
    await gotoPath(page, HOME)
    await show('colleague')
    await seen('deep-test-step-open').waitFor()
    await gotoPath(page, PAYMENTS)
    await seen('deep-test-gate-verify').waitFor({ timeout: 120_000 })
    assert.equal(await page.getByText(FINDING).count(), 0, `${name}: the gate shows no finding`)
    await picture('11-gate')
    await gotoPath(page, `${PAYMENTS}/findings/order-lookup`)
    await at(PAYMENTS)
    await seen('deep-test-gate-verify').waitFor({ timeout: 120_000 })
    assert.equal(await page.getByText(FINDING).count(), 0, `${name}: a finding's address shows the gate too`)

    // Somebody new has no security project: its address leads back to DeepTest and the menu lists none.
    await gotoPath(page, HOME)
    await show('first')
    await gotoPath(page, PAYMENTS)
    await at(HOME)
    await seen('deep-test-verify').waitFor({ timeout: 120_000 })
    await gotoPath(page, '/projects')
    const ownProject = page.getByText(seed.project.name, { exact: true }).filter({ visible: true }).first()
    await ownProject.waitFor({ timeout: 120_000 })
    await absent('security-project-payments', 'somebody new has no security project in the menu')
    assert.equal(helpShown, true, `${name}: the Help rail shows DeepTest's help`)
    assert.deepEqual(errors, [], `${name}: no page errors`)
    console.log(`deep-test shell: ${name} passed`)
  } catch (error) {
    await page.screenshot({ path: resolve(output, `failed-${name}.png`) }).catch(() => undefined)
    console.error(`deep-test shell: ${name} failed at ${page.url()}`)
    throw error
  } finally {
    await context.close()
  }
}

await mkdir(output, { recursive: true })
const api = await startApi({ readyTimeoutMs: 600_000 })
let admin = null
let browser = null
try {
  admin = await startAdmin({ readyTimeoutMs: 600_000 })
  browser = await launchBrowser()
  const seed = await seedTeam(api)
  // A dev server that has just started compiles the shell on its first request; that request gets the time.
  const warm = await openViewportContext(browser, { name: 'desktop', token: seed.token })
  const first = await warm.newPage()
  await first.page.goto(`${ADMIN_URL}/dev`, { timeout: 900_000, waitUntil: 'commit' })
  await first.page.locator('[data-testid="dev-deeptest"]').first().waitFor({ timeout: 600_000 })
  // DeepTest's own pages are loaded on demand, and their first load is where that reload happens.
  await first.page.goto(`${ADMIN_URL}${HOME}`, { timeout: 900_000, waitUntil: 'commit' })
  await first.page.locator('[data-testid="deep-test-verify"]').first().waitFor({ timeout: 600_000 })
  await first.page.waitForTimeout(3000)
  await warm.close()
  // Both widths are walked even when the first one fails, so one run reports on both.
  const failures = []
  for (const name of ['desktop', 'phone']) {
    await walk(browser, seed, name).catch((error) => { failures.push(name); console.error(error) })
  }
  console.log(`deep-test shell: pictures in ${output}`)
  assert.deepEqual(failures, [], 'every width passes')
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stopProcess(api)
}

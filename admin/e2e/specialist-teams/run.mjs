import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkOperatingProposal } from './operating-checks.mjs'
import { checkFirstTimeSubAgents, checkReadyMadeInDialog } from './ready-made-checks.mjs'
import { checkGoalActions, checkJobActions } from './job-actions.mjs'

const reuseExisting = process.env.NESSIE_SPECIALIST_TEAM_REUSE_SERVER === '1'
if (!reuseExisting) await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting })
const browser = await launchBrowser()
const screenshots = resolve(process.env.NESSIE_SPECIALIST_TEAM_SCREENSHOTS
  ?? resolve(REPO_ROOT, 'e2e/screenshots/specialist-teams'))
let activePage
const errors = []
try {
  await mkdir(screenshots, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } })
  activePage = page
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(30_000)
  await page.goto(`${ADMIN_URL}/e2e/specialist-teams/index.html`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await checkOperatingProposal(page, screenshots)
  const saved = page.getByTestId('saved-chat')
  const tab = page.getByTestId('sub-agents-tab')
  const proposal = page.getByTestId('proposed-chat')
  const outcome = page.getByTestId('outcome-chat')
  await outcome.getByText('Quick discovery', { exact: true }).waitFor()
  assert.equal(await outcome.getByText('Old blocker').count(), 0, 'resolved access no longer asks for setup')
  await outcome.getByText('private audience', { exact: false }).waitFor()
  await outcome.getByRole('link', { name: 'Open setup' }).waitFor()
  await outcome.screenshot({ path: resolve(screenshots, 'outcome-job-chat.png') })
  await outcome.getByRole('button', { name: 'Resume' }).click()
  await outcome.getByText('Read evidence').waitFor({ state: 'detached' })
  const profiles = page.getByTestId('curated-profiles')
  await profiles.screenshot({ path: resolve(screenshots, 'models-surface.png') })
  await profiles.getByRole('button', { name: 'Quick discovery' }).click()
  const editor = page.getByRole('dialog', { name: 'New profile' })
  await editor.getByRole('combobox', { name: 'Model' }).click()
  await page.getByRole('listbox').getByText('Economical model', { exact: true }).click()
  await editor.screenshot({ path: resolve(screenshots, 'curated-profile-editor.png') })
  await editor.getByRole('button', { name: 'Create profile' }).scrollIntoViewIfNeeded()
  await editor.screenshot({ path: resolve(screenshots, 'curated-profile-editor-actions.png') })
  await page.keyboard.press('Escape')
  for (const surface of [saved, tab, proposal]) await surface.locator('.team-diagram-svg svg').waitFor()
  assert.equal(await saved.locator('.node').count(), 4)
  assert.equal(await tab.locator('.node').count(), 4)
  assert.equal(await saved.locator('.node').allTextContents().then((names) => names.join('|')),
    await tab.locator('.node').allTextContents().then((names) => names.join('|')))
  await page.getByRole('button', { name: 'Light', exact: true }).click()
  await saved.screenshot({ path: resolve(screenshots, 'saved-chat-light.png') })
  await tab.screenshot({ path: resolve(screenshots, 'team-light.png') })
  await proposal.getByText('Read the team as a list', { exact: true }).click()
  assert.equal(await proposal.getByText('Assigns work to Reviewer', { exact: true }).count(), 2)
  await page.getByRole('button', { name: 'Stream partial', exact: true }).click()
  await proposal.getByText('The diagram is still being written.', { exact: true }).waitFor()
  assert.equal(await proposal.locator('.node').count(), 4, 'partial streams retain last valid draft')
  await page.getByRole('button', { name: 'Invalid', exact: true }).click()
  await proposal.getByText(/This diagram could not be displayed/).waitFor()
  assert.equal(await proposal.locator('script, foreignObject, a[href^="javascript:"]').count(), 0)
  await checkFirstTimeSubAgents(page, screenshots)
  await tab.getByRole('button', { name: 'Add sub-agent', exact: true }).click()
  const createRelationship = page.getByRole('dialog')
  const relationshipSubmit = createRelationship.getByRole('button', { name: 'Add this agent', exact: true })
  if (!process.argv.includes('--before')) {
    await relationshipSubmit.click()
    const specialistField = createRelationship.getByRole('combobox')
    const purposeField = createRelationship.getByRole('textbox')
    assert.equal(await specialistField.getAttribute('aria-invalid'), 'true')
    assert.equal(await purposeField.getAttribute('aria-invalid'), 'true')
    for (const field of [specialistField, purposeField]) {
      const errorId = await field.getAttribute('aria-describedby')
      assert.ok(errorId)
      assert.equal(await createRelationship.locator(`#${errorId}`).getAttribute('role'), 'alert')
    }
    assert.equal(await page.evaluate(() => window.__specialistFixture.snapshot().edges.length), 4,
      'an invalid relationship does not create an edge')
  }
  await createRelationship.screenshot({ path: resolve(screenshots,
    'desktop-add-sub-agent-required-error.png') })
  await page.getByRole('dialog').getByRole('combobox').selectOption({ label:
    'Accessibility specialist with an exceptionally long but readable name — planning-model' })
  await page.getByRole('dialog').getByRole('textbox').fill('Review keyboard and screen reader access.')
  // Adding makes the relationship, so it is the one button the new dialog keeps.
  await page.getByRole('dialog').getByRole('button', { name: 'Add this agent', exact: true }).click()
  await tab.getByText('Review keyboard and screen reader access.', { exact: true }).waitFor()
  assert.equal(await saved.locator('.node').count(), 4, 'saved chat remains its stated revision')
  const relationship = tab.getByTestId('specialist-relationships').locator('li')
    .filter({ hasText: 'Accessibility specialist' })
  await relationship.getByRole('button', { name: 'Edit', exact: true }).click()
  // An existing relationship saves as it changes: the switch is the save, and the dialog only closes.
  await page.getByRole('dialog').getByLabel('This agent may hand it work').uncheck()
  await page.getByRole('dialog').getByText('Saved', { exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).count(), 0)
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  await relationship.getByText(/Disabled/).waitFor()
  await tab.getByLabel('Show', { exact: true }).selectOption({ index: 1 })
  await tab.locator('.node').nth(6).waitFor()
  await tab.locator('.team-diagram-temporary').first().waitFor()
  assert.equal(await tab.locator('.team-diagram-temporary').count(), 2)
  assert.equal(await tab.getByTestId('specialist-assignment').count(), 7, 'repeated calls and same-principal workers retain separate assignments')
  assert.equal(await tab.getByTestId('specialist-assignment').last().getByRole('button').count(), 0,
    'a queued assignment has no run to open yet')
  await tab.getByTestId('specialist-job-runs').getByRole('button', { name: 'Run details', exact: true }).first().click()
  await page.getByRole('dialog').getByText('No tool calls recorded for this agent yet.', { exact: true }).waitFor()
  assert.match(await page.getByTestId('last-tool-path').textContent(), /000000000006\/runs\/.*000000000051\/tools$/)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  const repeat = tab.getByTestId('specialist-assignment').nth(3)
  await repeat.getByText('Awaiting input', { exact: true }).waitFor()
  await repeat.getByRole('button', { name: 'Run details', exact: true }).click()
  await page.getByRole('dialog').getByText('No tool calls recorded for this agent yet.', { exact: true }).waitFor()
  assert.match(await page.getByTestId('last-tool-path').textContent(), /000000000002\/runs\/.*000000000054\/tools$/)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  const generic = tab.getByTestId('specialist-assignment').nth(4)
  await generic.getByText('Partially complete', { exact: true }).waitFor()
  await generic.getByText('Vyplň schválený formulář a vrať přesné hodnoty.', { exact: true }).waitFor()
  await generic.getByRole('button', { name: 'Run details', exact: true }).click()
  await page.getByRole('dialog').getByText('No tool calls recorded for this agent yet.', { exact: true }).waitFor()
  assert.match(await page.getByTestId('last-tool-path').textContent(), /000000000001\/runs\/.*000000000055\/tools$/)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await tab.getByTestId('specialist-assignment').nth(5).getByText('Needs another capability', { exact: true }).waitFor()
  await tab.screenshot({ path: resolve(screenshots, 'generic-worker-receipts.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await tab.screenshot({ path: resolve(screenshots, 'generic-worker-receipts-phone.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.setViewportSize({ width: 1280, height: 1000 })
  await tab.getByRole('button', { name: 'Stop job', exact: true }).click()
  await tab.getByRole('button', { name: 'Stop job', exact: true }).waitFor({ state: 'detached' })
  await tab.screenshot({ path: resolve(screenshots, 'job-temporary-workers.png') })
  await tab.getByLabel('Show', { exact: true }).selectOption('')
  await tab.locator('.team-diagram-temporary').first().waitFor({ state: 'detached' })
  await tab.getByRole('button', { name: 'Expand diagram', exact: true }).click()
  await page.getByRole('dialog').locator('.team-diagram-svg svg').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await tab.locator('.node[role="link"]').last().focus()
  await page.keyboard.press('Enter')
  await page.getByTestId('location').filter({ hasText: '000000000005?tab=sub-agents' }).waitFor()
  await relationship.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await relationship.getByText('Review keyboard and screen reader access.', { exact: true }).waitFor()
  await relationship.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click()
  await tab.getByText('Review keyboard and screen reader access.', { exact: true }).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await tab.getByRole('button', { name: 'Add sub-agent', exact: true }).click()
  const phoneRelationship = page.getByRole('dialog')
  if (!process.argv.includes('--before')) {
    await phoneRelationship.getByRole('button', { name: 'Add this agent', exact: true }).click()
    assert.equal(await phoneRelationship.getByRole('combobox').getAttribute('aria-invalid'), 'true')
    assert.equal(await phoneRelationship.getByRole('textbox').getAttribute('aria-invalid'), 'true')
  }
  await phoneRelationship.screenshot({ path: resolve(screenshots, 'phone-add-sub-agent-required-error.png') })
  await phoneRelationship.getByRole('button', { name: 'Cancel', exact: true }).click()
  await saved.screenshot({ path: resolve(screenshots, 'saved-chat-phone-dark.png') })
  await tab.screenshot({ path: resolve(screenshots, 'team-phone-dark.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  for (const language of ['cs', 'de', 'fr', 'it', 'es', 'en-US', 'en-GB']) {
    await page.getByLabel('Language').selectOption(language)
    assert.equal(await tab.locator('button').first().evaluate((button) => button.scrollWidth <= button.clientWidth), true)
  }
  await page.setViewportSize({ width: 1280, height: 1000 })
  await checkReadyMadeInDialog(page, tab, screenshots)
  await outcome.getByRole('link', { name: 'Open team and work' }).click()
  await page.getByTestId('location').filter({ hasText: `job=00000000-0000-4000-8000-000000000090` }).waitFor()
  await tab.getByText('Prepare an evidence brief', { exact: true }).waitFor()
  await tab.screenshot({ path: resolve(screenshots, 'outcome-job-team.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await tab.getByRole('button', { name: 'Fit to screen', exact: true }).click()
  await tab.screenshot({ path: resolve(screenshots, 'outcome-job-team-phone.png') })
  await page.getByRole('button', { name: 'Revoke researcher', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('[data-testid="saved-chat"]')?.innerHTML
    .match(/Documentation researcher|architecture and implementation evidence/))
  await saved.locator('.node').nth(2).waitFor()
  assert.doesNotMatch(await saved.innerHTML(), /Documentation researcher|architecture and implementation evidence/)
  await page.goto(`${ADMIN_URL}/e2e/specialist-teams/index.html?goal=paused`)
  await outcome.getByRole('link', { name: 'Open team and work' }).click()
  await tab.getByTestId('goal-controls').getByText('Paused', { exact: true }).waitFor()
  assert.match(await tab.locator('select option:checked').first().innerText(), /Paused$/)
  assert.equal(await tab.getByText('Working', { exact: true }).count(), 0)
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await checkJobActions(page, ADMIN_URL)
    await checkGoalActions(page, ADMIN_URL)
  }
  assert.deepEqual(errors, [])
  await writeFile(resolve(screenshots, 'verification.json'), JSON.stringify({
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
    surface: 'Existing agent Sub-agents job assignments and Run details', mode: 'mock-api fixture',
    adminUrl: ADMIN_URL, viewports: [{ width: 1280, height: 1000 }, { width: 390, height: 844 }],
    locales: ['cs', 'de', 'fr', 'it', 'es', 'en-US', 'en-GB'],
    assertions: ['same-principal assignments create no node or self-edge', 'partial and needs_capability states render',
      'exact assignment run opens through existing Run details', 'phone page has no horizontal overflow',
      'revoked source agent is removed from the diagram'],
    screenshots: ['generic-worker-receipts.png', 'generic-worker-receipts-phone.png'],
    passed: true, errors,
  }, null, 2))
  console.log(`Specialist team browser checks passed; screenshots: ${screenshots}`)
} catch (error) {
  if (activePage) {
    await activePage.screenshot({ path: resolve(screenshots, 'failure.png'), fullPage: true })
    await writeFile(resolve(screenshots, 'failure.json'), JSON.stringify({
      url: activePage.url(), errors, failure: String(error),
      body: await activePage.locator('body').innerText(), server: admin.output(),
    }, null, 2))
  }
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}

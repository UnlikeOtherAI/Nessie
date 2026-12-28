import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkFixtureStorage, markFixtureStorage } from '../support/fixture-storage.mjs'
import { verifyMandatoryApps } from './mandatory.mjs'
import { verifyBoardSourcePicker } from './board-source.mjs'
import { checkAppDetailRecovery } from './detail.mjs'

const screenshotDirectory = 'e2e/screenshots/project-usability/app-connect-scope'
const screenshots = resolve(REPO_ROOT, screenshotDirectory)
const menuScreenshotPath = resolve(screenshots, 'project-audience-compact-menu.png')
const projectScreenshotPath = resolve(screenshots, 'project-audience-compact-project.png')
const reviewScreenshotPath = resolve(screenshots, 'mixed-pending-review-doorway.png')
const recoveryScreenshotPath = resolve(screenshots, 'account-recovery-actions.png')
const recoveryFailureScreenshotPath = resolve(screenshots, 'account-recovery-failure.png')

// The fixture shares the Admin origin. Opening a card or browsing the
// catalogue in this fresh context must leave browser sign-in untouched.
const checkFixtureIsolation = async (page) => {
  const base = `${ADMIN_URL}/e2e/app-connect-scope/`
  await markFixtureStorage(page)
  await page.goto(base + 'index.html?view=offer&connector=odoo')
  await page.getByRole('button', { name: 'Connect GitHub', exact: true }).waitFor()
  await page.getByTestId('app-setup-other-apps').click()
  await page.getByRole('button', { name: 'Connect RepoReader fixture', exact: true }).waitFor()
  await checkFixtureStorage(page)
  await page.goto(base + 'index.html?view=builtin&connector=odoo')
  await page.getByTestId('app-setup-open-integration').waitFor()
  await checkFixtureStorage(page)
  await page.goto(base + 'catalogue.html')
  await page.getByRole('textbox', { name: 'Search apps', exact: true }).waitFor()
  await checkFixtureStorage(page)
}

const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_APP_CONNECT_SCOPE_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
let page
try {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 720, width: 1280 } })
  // Exercise the blocked popup path without opening any real provider.
  await context.addInitScript(() => { window.open = () => null })
  page = await context.newPage()
  await checkFixtureIsolation(page)
  await checkAppDetailRecovery(page, ADMIN_URL)
  await page.goto(`${ADMIN_URL}/e2e/app-connect-scope/index.html`)
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--layer-modal') === '70')
  const audience = page.getByLabel('Choose who this app connection is for')
  await audience.waitFor()
  await audience.click()
  const menu = page.getByRole('listbox', { name: 'Choose who this app connection is for' })
  await menu.waitFor()
  await menu.getByRole('option', { name: 'Everyone in this team' }).click()
  await page.getByText('Everyone in the selected team can use this connection through agents that have access.').waitFor()
  assert.equal(await page.getByTestId('app-connect-confirm').isEnabled(), true)
  await audience.click()
  await menu.getByRole('option', { name: 'Custom', exact: true }).click()
  assert.equal(await page.getByTestId('app-connect-confirm').isEnabled(), false)
  const address = page.getByRole('combobox', { name: 'Address line' })
  for (const label of ['Morgan Rivers', 'Project · Fixture project', 'All projects in this team']) {
    await address.fill(label)
    await page.getByRole('option', { name: label, exact: true }).click()
  }
  assert.equal(await page.getByTestId('app-connect-confirm').isEnabled(), true)
  await address.press('Escape')
  await audience.click()
  const project = menu.getByRole('option', { name: 'A project' })
  await project.waitFor()
  await menu.evaluate(async (element) => {
    const animations = element.getAnimations({ subtree: true })
    await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)))
  })
  const hitTest = await project.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const elements = document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return {
      topmost: elements[0] === element || element.contains(elements[0]),
      stack: elements.slice(0, 3).map((node) => `${node.tagName}.${node.className}`),
    }
  })
  assert.equal(hitTest.topmost, true, `project option must be topmost over its modal owner: ${hitTest.stack.join(', ')}`)
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ fullPage: true, path: menuScreenshotPath })
  await page.keyboard.press('Escape')
  await page.getByRole('listbox', { name: 'Choose who this app connection is for' }).waitFor({ state: 'hidden' })
  await page.getByRole('heading', { name: 'Review connection to KiloTalk fixture' }).waitFor()
  await audience.click()
  await project.waitFor()
  await project.click()
  await page.getByTestId('app-connect-project-picker').waitFor()
  assert.equal(await page.getByTestId('app-connect-confirm').isDisabled(), true)
  assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls.length), 0)
  await page.screenshot({ fullPage: true, path: projectScreenshotPath })
  const projectPicker = page.getByTestId('app-connect-project-picker')
  const [targetId] = await projectPicker.selectOption({ label: 'Fixture project' })
  await audience.click()
  await project.click()
  assert.equal(await projectPicker.inputValue(), targetId, 'reselecting A project keeps the project')
  assert.equal(await page.getByTestId('app-connect-confirm').isEnabled(), true)
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('heading', { name: 'Review connection to KiloTalk fixture' }).waitFor({ state: 'hidden' })
  const review = page.getByRole('link', { name: 'Review capabilities' })
  await review.waitFor()
  assert.equal(
    await review.getAttribute('href'),
    '/admin/advanced/tools?status=pending_review&instance=44444444-4444-4444-8444-444444444444',
  )
  await page.screenshot({ fullPage: true, path: reviewScreenshotPath })
  await page.evaluate(() => { window.__appConnectScopeFixture.policyCalls.length = 0 })
  await page.getByRole('switch').click()
  await page.waitForFunction(() => window.__appConnectScopeFixture.policyCalls.length >= 3)
  await page.waitForTimeout(150)
  const policyCalls = await page.evaluate(() => window.__appConnectScopeFixture.policyCalls)
  assert.deepEqual(
    policyCalls,
    [
      '/api/v1/integrations/mcp/tools/tool-active-a/policy-targets/99999999-9999-4999-8999-999999999999',
      '/api/v1/integrations/mcp/tools/tool-active-b/policy-targets/99999999-9999-4999-8999-999999999999',
      '/api/v1/integrations/mcp/tools/tool-active-c/policy-targets/99999999-9999-4999-8999-999999999999',
      '/api/v1/integrations/mcp/tools/policy-targets',
    ],
  )
  await page.evaluate(() => {
    window.__appConnectScopeFixture.failPolicyPatchAt = 2
    window.__appConnectScopeFixture.policyCalls.length = 0
  })
  await page.getByRole('switch').click()
  await page.waitForFunction(() => window.__appConnectScopeFixture.policyCalls.length >= 3)
  await page.waitForTimeout(150)
  assert.deepEqual(
    await page.evaluate(() => window.__appConnectScopeFixture.policyCalls),
    [
      '/api/v1/integrations/mcp/tools/tool-active-a/policy-targets/99999999-9999-4999-8999-999999999999',
      '/api/v1/integrations/mcp/tools/tool-active-b/policy-targets/99999999-9999-4999-8999-999999999999',
      '/api/v1/integrations/mcp/tools/policy-targets',
    ],
  )
  await page.getByText('Only 1 of 3 capabilities changed — rate limited').waitFor()
  const recovery = page.getByLabel('Account recovery fixture')
  await recovery.getByRole('button', { name: 'Reconnect' }).waitFor()
  await page.screenshot({ fullPage: true, path: recoveryScreenshotPath })
  await recovery.getByRole('button', { name: 'Reconnect' }).click()
  await page.getByRole('heading', { name: 'Reconnect KiloTalk fixture' }).waitFor()
  const reconnect = page.getByRole('dialog', { name: 'Reconnect KiloTalk fixture' })
  await reconnect.getByRole('button', { name: 'Add the key', exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.__appConnectScopeFixture.calls
    .filter(call => call.path.endsWith('/reconnect')).map(call => call.path)), [
    '/api/v1/integrations/app-connections/77777777-7777-4777-8777-777777777777/reconnect',
  ])
  await reconnect.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('heading', { name: 'Reconnect KiloTalk fixture' }).waitFor({ state: 'hidden' })
  await recovery.getByRole('button', { name: 'Refresh capabilities' }).click()
  const refreshStatus = page.getByText('Capabilities updated: 3 available.', { exact: true })
  await refreshStatus.waitFor()
  assert.equal(await refreshStatus.getAttribute('role'), 'status')
  await page.evaluate(() => { window.__appConnectScopeFixture.refreshFailure = 'probe' })
  await recovery.getByRole('button', { name: 'Refresh capabilities' }).click()
  await recovery.getByText('Reconnect this account to refresh its capabilities.').waitFor()
  await recovery.getByRole('button', { name: 'Reconnect' }).waitFor()
  await page.evaluate(() => { window.__appConnectScopeFixture.refreshFailure = 'request' })
  await recovery.getByRole('button', { name: 'Refresh capabilities' }).click()
  await recovery.getByText("We couldn’t refresh capabilities. Try again.").waitFor()
  await page.screenshot({ fullPage: true, path: recoveryFailureScreenshotPath })
  assert.ok(
    (await page.evaluate(() => window.__appConnectScopeFixture.calls))
      .some((call) => call.path.endsWith('/refresh-capabilities')),
  )
  await page.goto(`${ADMIN_URL}/e2e/app-connect-scope/index.html?view=connect&connector=asana`)
  await page.getByRole('heading', { name: 'Review connection to Asana' }).waitFor()
  await page.getByTestId('app-connect-account-label').fill('Marketing Workspace')
  await audience.click()
  await menu.getByRole('option', { name: 'Everyone in this team' }).click()
  await page.getByRole('button', { name: 'Connect Asana' }).click()
  await page.waitForFunction(() => window.__appConnectScopeFixture.calls.some(call =>
    call.path === '/api/v1/integrations/apps/asana/connect'
    && call.body?.scopeType === 'team'
    && call.body?.accountLabel === 'Marketing Workspace'
    && !call.body.scopeId))
  await page.getByTestId('app-connect-popup-blocked').waitFor()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.goto(`${ADMIN_URL}/e2e/app-connect-scope/index.html?view=edit-audience&connector=asana&holdAudience=1`)
  const editAudience = page.getByRole('button', { name: 'Edit audience' })
  const saveAudience = page.getByRole('button', { name: 'Save audience' })
  await editAudience.click()
  await page.getByTestId('app-audience-account-label').fill('Updated Workspace')
  await audience.click()
  await menu.getByRole('option', { name: 'Custom', exact: true }).click()
  assert.equal(await saveAudience.isEnabled(), false)
  await address.fill('Morgan')
  await page.getByRole('option', { name: 'Morgan Rivers' }).click()
  await address.press('Escape')
  await saveAudience.click()
  await page.waitForFunction(() => window.__appConnectScopeFixture.calls.some(call => call.path.endsWith('/audience')))
  assert.ok(await page.getByTestId('app-audience-account-label').isDisabled())
  assert.ok(await audience.isDisabled())
  assert.ok(await address.isDisabled())
  await page.evaluate(() => window.dispatchEvent(new Event('resume-audience-save')))
  await saveAudience.waitFor({ state: 'hidden' })
  await editAudience.click()
  assert.equal(await page.getByTestId('app-audience-account-label').inputValue(), 'Updated Workspace')
  await page.getByRole('dialog', { name: 'Edit audience' }).getByText('Morgan Rivers', { exact: true }).waitFor()
  assert.equal(await saveAudience.isEnabled(), true)
  await page.goto(`${ADMIN_URL}/e2e/app-connect-scope/index.html?view=account-modes&connector=stripe`)
  const shop = page.getByRole('listitem').filter({ hasText: 'Shop' })
  const events = page.getByRole('listitem').filter({ hasText: 'Events' })
  await shop.getByRole('radio', { name: 'Basic', checked: true }).waitFor()
  await events.getByRole('radio', { name: 'Full' }).click()
  await events.getByRole('radio', { name: 'Full', checked: true }).waitFor()
  assert.equal(await shop.getByRole('radio', { name: 'Basic' }).isChecked(), true)
  await events.getByRole('radio', { name: 'Basic' }).click()
  await events.getByRole('radio', { name: 'Basic', checked: true }).waitFor()
  await verifyMandatoryApps(page, ADMIN_URL)
  await verifyBoardSourcePicker(page, ADMIN_URL)
  await context.close()
  console.log(`App connection scope proofs passed: ${menuScreenshotPath}, ${projectScreenshotPath}, ${reviewScreenshotPath}, ${recoveryScreenshotPath}, ${recoveryFailureScreenshotPath}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

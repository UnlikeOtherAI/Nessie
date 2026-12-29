import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { checkRepositorySearch } from './ci-search.mjs'

const baseline = process.env.CI_PAGE_BASELINE === '1'
const output = process.env.CI_PAGE_EVIDENCE_DIR
  ?? join(homedir(), '.nessie/testing/github-ci', baseline ? 'before' : 'after')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const errors = []
const captures = []
const capture = async (page, name) => {
  await page.screenshot({ path: join(output, name + '.png'), fullPage: true, animations: 'disabled' })
  captures.push(name)
}
const assertConnectionCentered = async page => {
  const card = await page.getByTestId('github-ci-connect').boundingBox()
  const body = await page.locator('.admin-page-body').boundingBox()
  assert(card && body && Math.abs(card.y + card.height / 2 - body.y - body.height / 2) < 2)
}
const assertRetryTarget = async page => {
  const button = await page.getByRole('button', { name: 'Retry', exact: true }).boundingBox()
  assert(button && button.width >= 44 && button.height >= 44)
}
const fixture = query => ADMIN_URL + '/e2e/dev/index.html?dashboard=full&page=ci&' + query
const follow = async (page, names) => {
  await page.getByRole('button', { name: /Choose repositories/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Repositories', exact: true })
  await dialog.getByRole('searchbox').fill('UnlikeOtherAI')
  for (const name of names) await dialog.getByRole('checkbox', { name, exact: true }).check()
  return dialog
}
try {
  assert((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      isMobile: width === 390, hasTouch: width === 390 })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    if (baseline) {
      await page.goto(fixture('ci=disconnected&state=first'))
      await page.getByTestId('failing-ci-page').waitFor()
      await page.getByText('No computers connected.', { exact: false }).waitFor()
      await capture(page, 'ci-disconnected-' + width)
      await page.goto(fixture('ci=ready'))
      await page.locator('.ci-pull-link').waitFor()
      await capture(page, 'ci-connected-' + width)
      await context.close()
      continue
    }
    await page.goto(ADMIN_URL + '/e2e/dev/index.html?dashboard=full&state=first&ci=disconnected')
    await page.getByTestId('dev-failing-ci').click()
    await page.getByRole('button', { name: 'Set up in Admin › Apps and connections', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.devFixture.monitorReads), 0)
    assert.equal(await page.locator('main').getByRole('button', { name: /Back/ }).count(), width === 390 ? 1 : 0)
    assert.equal(await page.getByTestId('dev-failing-ci').getAttribute('aria-current'), 'page')
    await assertConnectionCentered(page)
    await capture(page, 'ci-disconnected-' + width)
    await page.getByRole('button', { name: 'Set up in Admin › Apps and connections', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('main')?.dataset.fixturePath === '/admin/apps/github')
    assert.equal(await page.locator('main').getAttribute('data-fixture-search'), '?connect=true')
    await page.goto(fixture('ci=ready'))
    await page.getByText('Choose repositories to follow', { exact: true }).waitFor()
    await capture(page, 'ci-choose-' + width)
    assert.equal(await page.evaluate(() => window.githubCiFixture.reads
      .filter(read => read.path.endsWith('/pull-requests')).length), 0)
    const dialog = await follow(page, ['UnlikeOtherAI/Nessie', 'UnlikeOtherAI/nessie-computer'])
    await capture(page, 'ci-picker-' + width)
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('.ci-pull-link').length === 6)
    assert.equal(await page.getByLabel('Pull requests per repository', { exact: true }).inputValue(), '3')
    assert((await page.locator('.ci-pull-link').allTextContents()).every(text =>
      text.includes('UnlikeOtherAI/Nessie') || text.includes('UnlikeOtherAI/nessie-computer')))
    assert.equal(await page.evaluate(() => window.devFixture.monitorReads), 0)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await capture(page, 'ci-connected-' + width)
    await page.getByLabel('Pull requests per repository', { exact: true }).selectOption('1')
    await page.waitForFunction(() => document.querySelectorAll('.ci-pull-link').length === 2)
    for (const sort of ['oldest', 'repository', 'newest']) {
      await page.getByLabel('Sort by', { exact: true }).selectOption(sort)
      await page.waitForFunction(value => window.githubCiFixture.reads.some(read =>
        read.path.endsWith('/pull-requests') && read.body.sort === value), sort)
      await page.locator('.ci-pull-link').first().waitFor()
    }
    await page.reload()
    await page.waitForFunction(() => document.querySelectorAll('.ci-pull-link').length === 2)
    assert.equal(await page.getByLabel('Pull requests per repository', { exact: true }).inputValue(), '1')
    await page.goto(fixture('ci=ready&ciTeam=team-b'))
    await page.getByText('Choose repositories to follow', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Pull requests per repository', { exact: true }).count(), 0)
    await page.goto(fixture('ci=ready'))
    await page.waitForFunction(() => document.querySelectorAll('.ci-pull-link').length === 2)
    await page.evaluate(() => { window.githubCiFixture.error = 503 })
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await page.getByText('Could not read GitHub checks.', { exact: false }).waitFor()
    assert.equal(await page.locator('.ci-pull-link').count(), 0)
    if (width === 390) await assertRetryTarget(page)
    await capture(page, 'ci-read-error-' + width)
    await page.evaluate(() => { window.githubCiFixture.error = 0 })
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('.ci-pull-link').length === 2)
    await page.getByRole('button', { name: /Choose repositories/ }).click()
    const picker = page.getByRole('dialog', { name: 'Repositories', exact: true })
    for (const name of ['UnlikeOtherAI/Nessie', 'UnlikeOtherAI/nessie-computer']) {
      await picker.getByRole('checkbox', { name, exact: true }).click()
      assert.equal(await picker.getByRole('checkbox', { name, exact: true }).count(), 0)
    }
    await picker.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByText('Choose repositories to follow', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('Choose repositories to follow', { exact: true }).waitFor()
    await page.goto(fixture('ci=ready&ciSearch=recovery'))
    await checkRepositorySearch(page)
    if (width === 390) {
      await page.locator('main').getByRole('button', { name: /Back/ }).click()
      await page.getByTestId('dev-failing-ci').waitFor({ state: 'visible' })
    }
    await context.close()
  }
  if (!baseline) for (const width of [1280, 390]) for (const state of [
    'reconnect', 'unsupported', 'error', 'clear', 'partial',
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      isMobile: width === 390, hasTouch: width === 390 })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(fixture('ci=' + state))
    if (state === 'clear' || state === 'partial') {
      const picker = await follow(page, ['UnlikeOtherAI/Nessie'])
      await picker.getByRole('button', { name: 'Done', exact: true }).click()
      await page.getByText(state === 'clear' ? 'No failing checks in your selected repositories.'
        : 'Some GitHub results could not be loaded. This list may be incomplete. Refresh to try again.', { exact: true }).waitFor()
    } else await page.getByText(state === 'error' ? 'Could not read this team’s GitHub connection.'
      : state === 'reconnect' ? 'Reconnect GitHub for this team to see pull requests with failing checks.'
        : 'This GitHub connection does not offer repository and pull request search. '
          + 'Open Apps to choose a supported GitHub connection.',
    { exact: false }).waitFor()
    if (state === 'error' && width === 390) await assertRetryTarget(page)
    if (state === 'reconnect' || state === 'unsupported') await assertConnectionCentered(page)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await capture(page, 'ci-' + state + '-' + width)
    await context.close()
  }
  if (!baseline) for (const width of [1280, 390]) for (const kind of ['connection', 'report']) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      isMobile: width === 390, hasTouch: width === 390 })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(fixture('ci=ready&loading=github-ci-' + kind))
    if (kind === 'report') {
      const picker = await follow(page, ['UnlikeOtherAI/Nessie'])
      await picker.getByRole('button', { name: 'Done', exact: true }).click()
      await page.locator('.admin-table-frame .animate-pulse').first().waitFor({ state: 'visible' })
    } else await page.getByTestId('github-ci-connection-loading').waitFor({ state: 'visible' })
    assert.equal(await page.locator('.ci-pull-link').count(), 0)
    await capture(page, 'ci-' + kind + '-loading-' + width)
    await page.evaluate(() => window.releaseDevReads())
    if (kind === 'report') await page.waitForFunction(() => document.querySelectorAll('.ci-pull-link').length === 3)
    else await page.getByText('Choose repositories to follow', { exact: true }).waitFor()
    await context.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'manifest.json'), JSON.stringify({ baseline, captures }, null, 2))
  console.log('GitHub CI journeys passed: ' + output)
} catch (error) {
  console.error(admin.output().slice(-4000))
  throw error
} finally { await browser.close(); await stopProcess(admin) }

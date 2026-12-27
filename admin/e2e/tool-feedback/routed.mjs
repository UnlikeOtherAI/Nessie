import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { verifyApp } from './app.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.TOOL_FEEDBACK_SCREENSHOTS
if (!directory) throw Error('Set TOOL_FEEDBACK_SCREENSHOTS outside the worktree.')
const inside = relative(REPO_ROOT, resolve(directory))
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw Error('Use a durable external screenshot path.')
await mkdir(directory, { recursive: true })
const admin = await startAdmin({ reuseExisting: process.env.TOOL_FEEDBACK_REUSE_ADMIN === '1' })
let browser
const path = '/admin/advanced/tool-feedback'
const address = (page) => page.evaluate(() => window.__feedbackRouter.state.location)
const calls = (page) => page.evaluate(() => window.__feedbackCalls)
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', reducedMotion: 'reduce' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const open = async (at = '/admin/advanced/super-users', extra = {}) => {
      await page.goto(`${ADMIN_URL}/e2e/tool-feedback/routed.html?${new URLSearchParams({ at, ...extra })}`)
    }
    const shoot = async (name) => {
      await page.screenshot({ path: resolve(directory, `routed-${name}-${width}.png`), fullPage: true })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
      assert.deepEqual(errors, [])
    }
    await open()
    await page.getByRole('link', { name: 'System tool feedback', exact: true }).click()
    await page.getByRole('button', { name: /^Open report:/ }).first().waitFor()
    assert.equal((await address(page)).pathname, path)
    await shoot('list')
    const search = page.getByLabel('Search by meaning', { exact: true })
    await search.pressSequentially('app connection', { delay: 20 })
    assert.equal(await search.inputValue(), 'app connection')
    await page.waitForFunction(() => window.__feedbackCalls.some((call) =>
      new URL(call, location.origin).searchParams.get('query') === 'app connection'))
    assert.equal((await calls(page)).filter((call) => new URL(call, ADMIN_URL).searchParams.get('query')).length, 1,
      'Typing one phrase makes one debounced semantic request')
    assert.equal((await address(page)).search.includes('sort=similarity'), true)
    await page.getByLabel('Sort', { exact: true }).selectOption('oldest')
    await search.press('End')
    await search.pressSequentially(' instructions ', { delay: 20 })
    assert.equal(await search.inputValue(), 'app connection instructions ')
    await page.waitForFunction(() => window.__feedbackCalls.some((call) => {
      const params = new URL(call, location.origin).searchParams
      return params.get('query') === 'app connection instructions' && params.get('sort') === 'oldest'
    }))
    await page.getByRole('button', { name: 'Open report: App connection instructions did not name the next step', exact: true }).click()
    await page.getByTestId('tool-feedback-detail').getByText('70000000-0000-4000-8000-000000000005').waitFor()
    await shoot('detail')
    await page.getByRole('button', { name: 'Show similar issues', exact: true }).click()
    await page.getByText('Groups use a similarity score of 0.70 or higher.', { exact: false }).waitFor()
    await page.getByRole('button', { name: /^Open report: Connection/ }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: 'Open report: App connection instructions did not name the next step', exact: true }).count(), 0)
    await shoot('group')
    const groupSearch = page.getByLabel('Search text within this group', { exact: true })
    await groupSearch.pressSequentially('no such procedure')
    assert.equal(await groupSearch.inputValue(), 'no such procedure')
    await page.getByText('No reports match these filters.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'All reports', exact: true }).click()
    await page.getByRole('button', { name: /^Open report:/ }).first().waitFor()
    await page.getByLabel('System tool', { exact: true }).fill('connector_instance_probe')
    await page.waitForFunction(() => window.__feedbackCalls.some((call) => call.includes('tool=connector_instance_probe')))
    await page.getByLabel('Search readiness', { exact: true }).selectOption('failed')
    await page.getByRole('button', { name: 'Open report: Connection procedure issue 26', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: /^Open report:/ }).count(), 1)
    await shoot('filtered')
    await open(`${path}?limit=10`)
    await page.getByRole('button', { name: /^Open report:/ }).first().waitFor()
    await shoot('paged')
    await page.getByRole('button', { name: /Next page/ }).click()
    await page.waitForFunction(() => window.__feedbackCalls.some((call) => call.includes('page=2')))
    const pageTwoReport = 'Connection procedure issue 16'
    await page.getByRole('button', { name: `Open report: ${pageTwoReport}`, exact: true }).click()
    await page.getByTestId('tool-feedback-detail').getByRole('heading', { name: pageTwoReport }).waitFor()
    // The isolated router has no shell Back publisher; actual-app checks click the real control.
    await page.evaluate(() => window.__feedbackRouter.navigate(-1))
    await page.getByRole('button', { name: `Open report: ${pageTwoReport}`, exact: true }).waitFor()
    assert.equal(new URLSearchParams((await address(page)).search).get('page'), '2')
    await shoot('back')
    for (const role of ['owner', 'admin', 'member']) {
      for (const at of [path, `${path}/70000000-0000-4000-8000-000000000001`]) {
        await open(at, { superAdmin: '0', role })
        await page.getByText('Only installation superusers can read these reports.', { exact: true }).waitFor()
        assert.deepEqual(await calls(page), [])
      }
    }
    await shoot('denied')
    await open(path, { empty: '1' })
    await page.getByText('No procedure issues reported yet.', { exact: true }).waitFor()
    await shoot('empty')
    await open(path, { error: '1' })
    await page.getByText('Could not load reports. Try again.', { exact: true }).waitFor()
    await shoot('error')
    await context.close()
  }
  await verifyApp(directory)
  console.log(`Routed feedback flows verified: ${directory}`)
} finally { await browser?.close(); await stopProcess(admin) }

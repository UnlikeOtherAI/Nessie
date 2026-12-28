import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const computerCopy = JSON.parse(await readFile(
  new URL('../../src/i18n/locales/en-GB/computersHome.json', import.meta.url), 'utf8',
))
const commonCopy = JSON.parse(await readFile(
  new URL('../../src/i18n/locales/en-GB/common.json', import.meta.url), 'utf8',
))
const feedbackCopy = JSON.parse(await readFile(
  new URL('../../src/i18n/locales/en-GB/feedback.json', import.meta.url), 'utf8',
))
await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const artifacts = process.env.NESSIE_INDEX_ARTIFACTS_DIR
  ?? resolve('e2e/screenshots/index-consistency')
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
await mkdir(artifacts, { recursive: true })
const errors = []
try {
  for (const [width, height] of [[390, 844], [820, 1180], [1440, 1000]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000 })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const surface of ['feedback', 'pricing', 'teams', 'statuses', 'agents', 'triggers', 'computers', 'projects']) {
      await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=${surface}&native=1`)
      await page.getByRole('heading', { level: 1 }).waitFor()
      const footer = page.locator('.admin-page-footer')
      await footer.getByLabel('Items per page').waitFor()
      await page.waitForTimeout(100)
      const geometry = await page.evaluate(() => {
        const footer = document.querySelector('.admin-page-footer')
        const body = document.querySelector('.admin-page-body')
        const control = footer.querySelector('select').getBoundingClientRect()
        return { bottom: control.bottom, floor: footer.getBoundingClientRect().bottom,
          bodyBottom: body.getBoundingClientRect().bottom, footerTop: footer.getBoundingClientRect().top,
          viewport: innerHeight, width: document.documentElement.scrollWidth, viewportWidth: innerWidth }
      })
      assert.ok(geometry.bottom <= height - 64, JSON.stringify(geometry))
      assert.ok(Math.abs(geometry.floor - height) <= 1, JSON.stringify(geometry))
      assert.ok(geometry.bodyBottom <= geometry.footerTop + 1, JSON.stringify(geometry))
      assert.ok(geometry.width <= geometry.viewportWidth, JSON.stringify(geometry))
      await footer.getByLabel('Items per page').selectOption('10')
      await footer.getByText('Page 1 of 4', { exact: true }).waitFor()
      await footer.getByRole('button', { name: 'Next page' }).click()
      await footer.getByText('Page 2 of 4', { exact: true }).waitFor()
      await footer.getByRole('button', { name: 'Previous page' }).click()
      await footer.getByText('Page 1 of 4', { exact: true }).waitFor()
      if (surface === 'pricing') {
        await page.getByText('Cached output $/M: $0.25', { exact: true }).first().waitFor()
        await page.getByText('Cache write $/M: $0.75', { exact: true }).first().waitFor()
      }
      await page.screenshot({ path: resolve(artifacts, `${surface}-${width}.png`), fullPage: true })
      if (surface === 'projects') {
        const limited = page.getByRole('row').filter({ hasText: 'Project 2' }).first()
        assert.equal(await limited.getByRole('button').count(), 0)
        assert.equal(await limited.getAttribute('tabindex'), null)
        await limited.click()
        assert.ok(page.url().includes('surface=projects'))
        // A team member can read a public board without joining its project.
        const readable = page.getByRole('button', { name: 'Open Project 3', exact: true })
        await readable.click()
        await page.waitForURL('**/projects/00000000-0000-4000-8000-000000000003')
        await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=projects&native=1`)
        await page.getByRole('button', { name: 'Open Project 1', exact: true }).click()
        assert.ok(page.url().endsWith('/projects/00000000-0000-4000-8000-000000000001'))
        await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=projects&native=1`)
      }
      if (surface === 'computers') {
        await page.getByRole('button', { name: 'Add a computer', exact: true }).first().click()
        const pairing = page.getByRole('dialog', { name: computerCopy.add.title, exact: true })
        await pairing.getByRole('heading', { name: computerCopy.add.installed.title, exact: true }).waitFor()
        await pairing.getByRole('button', { name: computerCopy.add.installed.notYet, exact: true }).waitFor()
        await page.waitForTimeout(300)
        await page.screenshot({ path: resolve(artifacts, `computer-pairing-${width}.png`), fullPage: true })
        await pairing.getByRole('button', { name: computerCopy.add.installed.yes, exact: true }).click()
        await pairing.getByRole('heading', { name: computerCopy.add.code.title, exact: true }).waitFor()
        await pairing.getByRole('button', { name: computerCopy.back, exact: true }).click()
        await pairing.getByRole('heading', { name: computerCopy.add.installed.title, exact: true }).waitFor()
        await pairing.getByRole('button', { name: 'Cancel', exact: true }).click()
        await pairing.waitFor({ state: 'hidden' })
      }
    }
    await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=statuses&state=short&native=1`)
    await page.getByRole('button', { name: 'Open: Working', exact: true }).waitFor()
    assert.equal(await page.getByLabel('Items per page').count(), 0)
    await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=pricing&ownerOnly&native=1`)
    await page.getByText('Instance super-admin access required', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Add a price' }).count(), 0)
    assert.equal(await page.getByLabel('Items per page').count(), 0)
    await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=pricing&state=short&native=1`)
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const deletion = page.getByRole('dialog')
    await deletion.getByRole('button', { name: 'Delete pricing', exact: true }).click()
    await deletion.getByRole('alert').waitFor()
    assert.equal(await page.locator('[role="alert"]').count(), 1, 'only the open confirmation announces the failure')
    assert.ok(await deletion.isVisible())
    await deletion.getByRole('button', { name: 'Cancel', exact: true }).click()
    await deletion.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('[role="alert"]').count(), 0)
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await deletion.waitFor()
    assert.equal(await deletion.getByRole('alert').count(), 0)
    await deletion.getByRole('button', { name: 'Delete pricing', exact: true }).click()
    await deletion.getByRole('alert').waitFor()
    await page.evaluate(() => window.indexFixture.allowWrite())
    await deletion.getByRole('button', { name: 'Delete pricing', exact: true }).click()
    await deletion.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Delete', exact: true }).waitFor({ state: 'detached' })
    assert.equal(await page.locator('[role="alert"]').count(), 0)
    await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=feedback&state=short&native=1`)
    await page.getByText('Feedback 1', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Send feedback', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const sendFeedback = dialog.getByRole('button', { name: 'Send feedback', exact: true })
    assert.equal(await sendFeedback.isDisabled(), !expectInlineValidation)
    await sendFeedback.click()
    if (expectInlineValidation) {
      assert.equal(await dialog.getByLabel('Title', { exact: false }).getAttribute('aria-invalid'), 'true')
      assert.equal(await dialog.getByLabel('Details', { exact: false }).getAttribute('aria-invalid'), 'true')
      await dialog.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
    }
    await page.screenshot({ path: resolve(artifacts, `feedback-required-validation-${width}.png`), fullPage: true })
    await dialog.getByLabel('Title', { exact: false }).fill('Saved feedback from browser')
    await dialog.getByLabel('Details', { exact: false }).fill('A verified persistent fixture write.')
    await sendFeedback.click()
    await dialog.getByText(commonCopy.forms.serviceUnavailable, { exact: true }).waitFor()
    assert.equal((await page.evaluate(() => window.indexFixture.saved())).includes('Saved feedback from browser'), false)
    await page.evaluate(() => window.indexFixture.allowWrite())
    await dialog.getByRole('button', { name: 'Send feedback', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByText('Saved feedback from browser', { exact: true }).waitFor()
    assert.equal((await page.evaluate(() => window.indexFixture.saved()))[0], 'Saved feedback from browser')
    await page.screenshot({ path: resolve(artifacts, `feedback-saved-${width}.png`), fullPage: true })
    for (const state of ['empty', 'error']) {
      const url = `${ADMIN_URL}/e2e/index-consistency/index.html?surface=feedback&state=${state}`
      const pageSize = page.locator('.admin-page-footer').getByLabel('Items per page')
      const message = page.getByText(feedbackCopy.list[state])
      const retry = page.getByRole('button', { name: 'Retry', exact: true })
      await page.goto(`${url}&limit=25`)
      await message.waitFor()
      assert.equal(await pageSize.count(), 0)
      assert.equal(await retry.count(), state === 'error' ? 1 : 0)
      await page.screenshot({ path: resolve(artifacts, `feedback-${state}-${width}.png`), fullPage: true })
      // Even without rows, a widened list must still let the reader restore the default size.
      await page.goto(`${url}&limit=50`)
      await message.waitFor()
      assert.equal(await pageSize.inputValue(), '50')
      for (const name of ['Previous page', 'Next page']) {
        assert.equal(await page.getByRole('button', { name, exact: true }).isDisabled(), true)
      }
      await pageSize.selectOption('25')
      await pageSize.waitFor({ state: 'detached' })
      await message.waitFor()
      assert.equal(await retry.count(), state === 'error' ? 1 : 0)
    }
    const directoryUrl = `${ADMIN_URL}/e2e/index-consistency/index.html?surface=threads&state=short&directory=retry`
    await page.goto(directoryUrl)
    const channelError = page.getByText('Could not load channels. Retry', { exact: true })
    const card = page.getByRole('article').filter({ has: page.getByText('Conversation 1', { exact: true }) })
    const replyBox = card.locator('[contenteditable="true"]')
    await channelError.waitFor()
    await card.getByText('A question for the team.', { exact: true }).waitFor()
    assert.equal(await replyBox.count(), 0)
    await channelError.getByRole('button', { name: 'Retry', exact: true }).click()
    await replyBox.waitFor()
    assert.equal(await channelError.count(), 0)
    assert.equal(page.url(), directoryUrl)
    const directoryCalls = await page.evaluate(() => window.indexFixture.calls)
    assert.equal(directoryCalls.filter(call => call.path === '/api/v1/messaging/channels').length, 2)
    assert.equal(directoryCalls.filter(call => call.path.startsWith('/api/v1/messaging/threads/activity')).length, 1)
    assert.equal(directoryCalls.filter(call => call.method !== 'GET').length, 0)
    await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=threads&state=retry&limit=10`)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.getByText('Conversation 1', { exact: true }).waitFor()
    if (width === 1440) {
      const filter = page.getByRole('switch', { name: 'Unread only', exact: true })
      await page.getByRole('button', { name: 'Next page', exact: true }).click()
      await page.getByText('Conversation 11', { exact: true }).waitFor()
      await filter.click()
      await page.getByText('No unread threads', { exact: true }).waitFor()
      await filter.click()
      await page.getByText('Conversation 1', { exact: true }).waitFor()
      assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams),
        { surface: 'threads', state: 'retry', limit: '10' })
      const unreadFixture = `${ADMIN_URL}/e2e/index-consistency/index.html?surface=threads&state=unread&limit=10`
      for (const bulk of [false, true]) {
        const first = bulk ? unreadFixture : `${unreadFixture}&refuseMark=1`
        await page.goto(first)
        if (!await filter.isChecked()) await filter.click()
        await page.getByRole('button', { name: 'Next page', exact: true }).click()
        await page.getByText('Conversation 11', { exact: true }).waitFor()
        const mark = page.getByRole('button', { name: bulk ? 'Mark all as read' : 'Mark read', exact: true })
        if (!bulk) {
          const second = page.url()
          await mark.click()
          await page.waitForFunction(() => {
            const calls = window.indexFixture.calls
            const write = calls.findIndex((call) => call.method === 'POST' && call.path.endsWith('/read'))
            return write >= 0 && calls.slice(write + 1).some((call) => call.path.includes('/threads/activity?'))
          })
          assert.equal(page.url(), second, 'a failed mark keeps the current page')
        }
        await mark.click()
        await page.waitForURL(first)
        await page.getByText(bulk ? 'No unread threads' : 'Conversation 1', { exact: true }).waitFor()
        assert.equal(await filter.isChecked(), true)
        assert.equal(await page.getByRole('button', { name: 'Mark read', exact: true }).count(), bulk ? 0 : 10)
      }
      await filter.click()
      await page.getByText('Conversation 1', { exact: true }).waitFor()
    }
    await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=keyboard`)
    await page.getByRole('button', { name: 'Activate', exact: true }).focus()
    await page.keyboard.press('Enter')
    assert.deepEqual(await page.evaluate(() => window.indexFixture.counts()), { activation: 1, openCount: 0 })
    await page.getByRole('button', { name: 'Open row', exact: true }).focus()
    await page.keyboard.press('Enter')
    assert.deepEqual(await page.evaluate(() => window.indexFixture.counts()), { activation: 1, openCount: 1 })
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(`Index consistency flows passed; screenshots: ${artifacts}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

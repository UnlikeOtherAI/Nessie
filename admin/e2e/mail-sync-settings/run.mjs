import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createEmailAddressFixtures } from '../email-addresses/fixtures.mjs'
import { adminUrl, FIRST_PAGE_TIMEOUT_MS, startAdmin } from '../connected-mail/servers.mjs'

const screenshots = process.env.MAIL_SYNC_SETTINGS_SCREENSHOTS ?? resolve('..', 'e2e', 'screenshots', 'mail-sync-settings')
await mkdir(screenshots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
try {
  for (const width of [1280, 390]) {
    const fixture = createEmailAddressFixtures()
    let minutes = null
    let canManage = true
    let failWrite = false
    const writes = []
    let actions = { defaultAction: 'none', folderActions: {} }
    const actionWrites = []
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'mail-sync-e2e')
      class QuietWebSocket extends EventTarget {
        static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
        readyState = QuietWebSocket.OPEN
        close() { this.readyState = QuietWebSocket.CLOSED; this.dispatchEvent(new Event('close')) }
        send() {}
      }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', async (route, request) => {
      if (decodeURIComponent(new URL(request.url()).pathname).endsWith('/mail-automation')) {
        if (request.method() === 'PUT') {
          if (failWrite) return route.fulfill({ status: 500, contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Controlled folder save failure' } }) })
          actions = request.postDataJSON(); actionWrites.push(actions)
        }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
          ...actions, canManage, folders: [{ id: 'INBOX', name: 'Inbox', excluded: false },
            { id: 'Junk', name: 'Junk', excluded: true }, { id: 'Work', name: 'Work', excluded: false }, { id: 'SENT', name: 'Sent Items', excluded: true }],
          agents: [{ id: fixture.ids.agentA, name: 'Support Bot' }, { id: fixture.ids.agentB, name: 'Sales Bot' }],
          readerStates: { [fixture.ids.agentA]: { name: 'Support Bot', status: 'paused',
            triggerId: '10000000-0000-4000-8000-000000000005' } },
          clientsResponder: { agentId: fixture.ids.agentA, name: 'Support Bot', mode: 'draft',
            settingsUrl: `/comms/accounts/${fixture.ids.endpoint}` },
        } }) })
      }
      if (decodeURIComponent(new URL(request.url()).pathname).endsWith('/mail-sync')) {
        if (request.method() === 'PUT') {
          if (failWrite) return route.fulfill({ status: 500, contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Controlled save failure' } }) })
          minutes = request.postDataJSON().pollIntervalMinutes; writes.push(minutes)
        }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
          canManage, defaultPollIntervalMinutes: 10, pollIntervalMinutes: minutes,
        } }) })
      }
      return fixture.respond(route, request)
    })
    const page = await context.newPage()
    const url = `${adminUrl}/admin/email-addresses/mailbox:${fixture.ids.mailbox}`
    await page.goto(url, { timeout: FIRST_PAGE_TIMEOUT_MS, waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Mail updates', exact: true }).waitFor({ timeout: FIRST_PAGE_TIMEOUT_MS })
    const input = page.getByLabel('Check interval (minutes, optional)')
    const syncSection = page.getByRole('heading', { name: 'Mail updates', exact: true }).locator('xpath=ancestor::section[1]')
    const commit = async (value, count) => {
      await input.fill(value)
      await input.press('Tab')
      for (let attempt = 0; attempt < 100 && writes.length < count; attempt += 1) await page.waitForTimeout(50)
    }
    const whole = page.getByLabel('Whole mailbox', { exact: true })
    await page.getByText('No action leaves the configured Clients replies in place.', { exact: false }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Manage Clients replies' }).getAttribute('href'),
      `/comms/accounts/${fixture.ids.endpoint}`)
    const folderSection = page.getByRole('heading', { name: 'Folder actions', exact: true })
      .locator('xpath=ancestor::section[1]')
    const choose = async (control, name) => {
      await control.click()
      await page.getByRole('menuitemradio', { name, exact: true }).click()
    }
    const addException = async (folder) => {
      await folderSection.getByRole('button', { name: 'Add', exact: true }).click()
      await page.getByRole('menuitem', { name: folder, exact: true }).click()
    }
    const saved = async (count) => {
      for (let attempt = 0; attempt < 100 && actionWrites.length < count; attempt += 1) await page.waitForTimeout(50)
      assert.equal(actionWrites.length, count, 'each choice saves when it is made')
      await page.waitForFunction(() => !document.querySelector('[aria-label="Whole mailbox"][disabled]'))
    }
    assert.equal(await whole.getAttribute('data-value'), 'none')
    await whole.click()
    assert.equal(await page.getByRole('menuitemradio', { name: 'Same as whole mailbox', exact: true }).count(), 0)
    assert.equal(await page.getByRole('menuitemradio', { name: 'Inherit', exact: true }).count(), 0)
    const agentOption = page.getByRole('menuitemradio', { name: 'Support Bot', exact: true })
    assert.ok(await agentOption.locator('[aria-hidden="true"] span').count() > 0, 'agent option has its IdentityTile')
    await page.screenshot({ animations: 'disabled', path: resolve(screenshots, `${width}-agent-choices.png`), fullPage: true })
    await page.keyboard.press('Escape')
    for (const folder of ['Inbox', 'Junk', 'Work', 'Sent Items']) {
      assert.equal(await page.getByLabel(folder, { exact: true }).count(), 0, `${folder} is not an exception yet`)
    }
    assert.equal(await folderSection.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'no Save to forget')
    await folderSection.getByText('Different for a folder…', { exact: true }).waitFor()
    await addException('Sent Items')
    const sent = page.getByLabel('Sent Items', { exact: true })
    assert.equal(await sent.getAttribute('data-value'), 'none', 'Sent is skipped until it is set differently')
    assert.equal(actionWrites.length, 0, 'adding a folder alone saves nothing')
    await choose(sent, 'Support Bot')
    await saved(1)
    assert.deepEqual(actionWrites[0], { defaultAction: 'none', folderActions: { SENT: fixture.ids.agentA } })
    await choose(whole, 'Support Bot')
    await saved(2)
    await addException('Work')
    await page.getByLabel('Work', { exact: true }).click()
    await page.getByRole('menuitemradio', { name: 'Same as whole mailbox', exact: true }).waitFor()
    await page.getByRole('menuitemradio', { name: 'No action', exact: true }).click()
    await saved(3)
    assert.deepEqual(actionWrites[2], { defaultAction: fixture.ids.agentA,
      folderActions: { SENT: fixture.ids.agentA, Work: 'none' } })
    await page.reload()
    await whole.waitFor()
    assert.equal(await whole.getAttribute('data-value'), fixture.ids.agentA)
    assert.equal(await page.getByLabel('Work', { exact: true }).getAttribute('data-value'), 'none')
    assert.equal(await page.getByLabel('Inbox', { exact: true }).count(), 0, 'only exceptions are listed')
    await page.screenshot({ animations: 'disabled', path: resolve(screenshots, `${width}-folder-actions.png`), fullPage: true })
    await choose(page.getByLabel('Work', { exact: true }), 'Same as whole mailbox')
    await saved(4)
    assert.deepEqual(actionWrites[3], { defaultAction: fixture.ids.agentA,
      folderActions: { SENT: fixture.ids.agentA } }, 'choosing the default again removes the exception')
    await page.getByLabel('Work', { exact: true }).waitFor({ state: 'detached' })
    await page.getByRole('link', { name: 'Manage Clients replies' }).scrollIntoViewIfNeeded()
    await page.screenshot({ animations: 'disabled', path: resolve(screenshots, `${width}-clients-doorway.png`), fullPage: true })
    assert.equal(await syncSection.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'the interval saves on blur')
    await commit('3', 1)
    assert.deepEqual(writes, [3])
    await page.reload()
    await input.waitFor()
    assert.equal(await input.inputValue(), '3')
    await commit('', 2)
    assert.deepEqual(writes, [3, null])
    assert.ok((await input.boundingBox()).height >= 44)
    await commit('2000', 2)
    assert.deepEqual(writes, [3, null], 'an interval the route would refuse waits instead of saving')
    assert.equal(await syncSection.getByRole('alert').count(), 0)
    await commit('', 2)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await page.screenshot({ animations: 'disabled', path: resolve(screenshots, `${width}-account.png`), fullPage: true })
    failWrite = true
    await choose(whole, 'No action')
    await folderSection.getByRole('alert').filter({ hasText: 'Could not save. Try again.' }).waitFor()
    assert.equal(actionWrites.length, 4, 'a failed folder save preserves the saved actions')
    assert.equal(await whole.getAttribute('data-value'), fixture.ids.agentA, 'the saved choice shows again')
    await page.screenshot({ animations: 'disabled', path: resolve(screenshots, `${width}-failed-folder-save.png`), fullPage: true })
    await commit('5', 2)
    await syncSection.getByRole('alert').filter({ hasText: 'Could not save. Try again.' }).waitFor()
    assert.equal(await input.inputValue(), '', 'the field draws back what the server holds')
    assert.deepEqual(writes, [3, null], 'a failed save preserves the previous interval')
    await page.screenshot({ animations: 'disabled', path: resolve(screenshots, `${width}-failed-save.png`), fullPage: true })
    canManage = false
    await page.reload()
    await page.getByText('Check every 10 minutes.', { exact: true }).waitFor()
    assert.equal(await input.count(), 0)
    const readers = page.getByRole('group', { name: 'Inbox readers' })
    const supportReader = readers.getByRole('checkbox', { name: 'Support Bot' })
    const salesReader = readers.getByRole('checkbox', { name: 'Sales Bot' })
    await readers.waitFor()
    assert.equal(await supportReader.isDisabled(), true)
    canManage = true
    failWrite = false
    await page.reload()
    await supportReader.check()
    await saved(5)
    await salesReader.check()
    await saved(6)
    assert.deepEqual(actionWrites[5].inboxAgentIds, [fixture.ids.agentA, fixture.ids.agentB])
    await page.reload()
    await salesReader.waitFor()
    assert.equal(await supportReader.isChecked(), true)
    assert.equal(await salesReader.isChecked(), true)
    const paused = readers.getByRole('link', { name: 'Paused' })
    assert.equal(await paused.getAttribute('href'), '/admin/automations/triggers/10000000-0000-4000-8000-000000000005')
    const reasonId = await supportReader.getAttribute('aria-describedby')
    assert.equal(await page.locator(`[id="${reasonId}"]`).innerText(), 'Paused')
    await supportReader.uncheck()
    await saved(7)
    assert.deepEqual(actionWrites[6].inboxAgentIds, [fixture.ids.agentB])
    await context.close()
  }
  process.stdout.write(`mail-sync-settings: desktop and phone save/reload/reset/failure passed; ${screenshots}\n`)
} finally { await browser.close(); await admin.stop() }

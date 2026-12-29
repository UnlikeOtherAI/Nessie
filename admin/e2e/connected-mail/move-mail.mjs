import assert from 'node:assert/strict'
import { createMailFixtures, startMailReaderSession } from './fixtures.mjs'

const account = '/api/v1/comms/mail/accounts/gmail/gmail-1'
const folder = (id, selectable = true) => ({ id, name: id, role: 'custom', unreadCount: 0, selectable })

export const moveMailJourneys = async (browser, adminUrl) => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const base = createMailFixtures()
    const moves = []
    const errors = []
    const release = Promise.withResolvers()
    let reads = 0
    try {
      await context.addInitScript(startMailReaderSession, 'en-GB')
      await context.route('**/api/**', async (route, request) => {
        const { pathname } = new URL(request.url())
        if (pathname === account + '/folders' && request.method() === 'GET') {
          if (++reads === 1) {
            await release.promise
            return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } })
          }
          const folders = [folder('Accounts'), folder('Parent', false), folder('Receipts')]
          return route.fulfill({ json: { data: { folders } } })
        }
        if (pathname === account + '/threads/organise' && request.method() === 'POST') {
          moves.push(request.postDataJSON())
          return route.fulfill({ json: { data: { threadIds: ['thread-2'], updatedCount: 1 } } })
        }
        return base.respond(route, request)
      })
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(adminUrl + '/channels/inbox/mail/gmail/gmail-1/threads/thread-2', { waitUntil: 'domcontentloaded' })
      const dialog = page.getByRole('dialog', { name: 'Move to folder' })
      const submit = dialog.getByRole('button', { name: 'Move', exact: true })
      const picker = dialog.getByRole('combobox', { name: 'Destination folder' })
      const open = async () => {
        await page.getByTestId('connected-mail-conversation').getByRole('button', { name: 'More actions' }).click()
        await page.getByRole('menuitem', { name: 'Move', exact: true }).click()
        await dialog.waitFor()
      }
      await open()
      assert.ok(await submit.isDisabled())
      release.resolve()
      await dialog.getByText('Could not load mailbox folders.').waitFor()
      assert.ok(await submit.isDisabled())
      await dialog.getByRole('button', { name: 'Retry' }).click()
      await picker.waitFor()
      assert.equal(await picker.locator('option[value="Parent"]').count(), 0)
      await picker.selectOption('Receipts')
      assert.ok(await submit.isEnabled())
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await dialog.waitFor({ state: 'hidden' })
      await open()
      assert.equal(await picker.inputValue(), '')
      assert.ok(await submit.isDisabled())
      assert.deepEqual(moves, [])
      await picker.selectOption('Accounts')
      await submit.click()
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(moves, [{
        action: 'move', folder: 'INBOX', targetFolder: 'Accounts', threadIds: ['thread-2'],
      }])
      assert.deepEqual(base.unhandled, [])
      assert.deepEqual(errors, [])
    } finally {
      release.resolve()
      await context.close()
    }
  }
}

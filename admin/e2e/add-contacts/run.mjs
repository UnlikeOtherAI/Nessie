import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Contacts with lists, the New list dialog and every state of
 * the Add contacts dialog over mock data, at 1280 and 390 px, then one run
 * through the dialog from pasted text to a new list. A design-approval
 * suite: it asserts only that each screen rendered without a page error and
 * that its headline is on screen.
 */
const output = resolve(process.env.ADD_CONTACTS_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/add-contacts'))
const FIXTURE = `${ADMIN_URL}/e2e/add-contacts/index.html`
const SCREENS = [
  { headline: 'Contacts', name: 'contacts', query: 'lists=3', where: 'main' },
  { headline: 'Contacts', name: 'contacts-no-lists', query: 'lists=0', where: 'main' },
  { headline: 'Add contacts', name: 'sidebar-plus-menu', query: 'lists=3', where: 'menu' },
  { headline: 'New list', name: 'new-list', query: 'newlist=1' },
  { headline: 'Trade fair 2026', name: 'list-empty', query: 'page=list&listId=l3', where: 'main' },
  { headline: 'Prague leads', name: 'list-some', query: 'page=list&listId=l2', where: 'main' },
  { headline: 'By hand', name: 'add-by-hand', query: 'add=1&way=hand' },
  { headline: 'A CSV or Excel file', name: 'add-import-file', query: 'add=1&way=import&source=file' },
  { headline: 'connections.csv', name: 'add-import-file-chosen', query: 'add=1&way=import&source=file&file=1' },
  { headline: 'Could not read', name: 'add-import-file-failed', query: 'add=1&way=import&source=file&file=1&fail=read' },
  { headline: 'Your LinkedIn connections', name: 'add-import-linkedin', query: 'add=1&way=import&source=linkedin' },
  { headline: 'An audience from Mailchimp', name: 'add-import-mailchimp', query: 'add=1&way=import&source=mailchimp' },
  { headline: 'Connected as', name: 'add-import-mailchimp-connected', query: 'add=1&way=import&source=mailchimp&connected=1' },
  { headline: 'Contacts from HubSpot', name: 'add-import-hubspot', query: 'add=1&way=import&source=hubspot' },
  { headline: 'not connected', name: 'add-import-hubspot-none', query: 'add=1&way=import&source=hubspot&hubspot=none' },
  { headline: 'already in Nessie', name: 'add-import-hubspot-crm', query: 'add=1&way=import&source=hubspot&hubspot=crm' },
  { headline: 'Text with people in it', name: 'add-paste', query: 'add=1&way=paste' },
  { headline: 'Reading connections.csv', name: 'add-reading', query: 'add=1&way=import&source=file&step=reading' },
  { headline: '48 people found', name: 'add-review-file', query: 'add=1&way=import&source=file&step=review' },
  { headline: '5,000 people found', name: 'add-review-5000', query: 'add=1&way=import&source=file&step=review&found=5000' },
  { headline: '4 people found', name: 'add-review-text', query: 'add=1&way=paste&step=review' },
  { headline: 'List name', name: 'add-review-new-list', query: 'add=1&way=paste&step=review&list=new' },
  { headline: 'already have a list', name: 'add-review-list-taken', query: 'add=1&way=paste&step=review&list=taken' },
  { headline: 'Adding', name: 'add-adding', query: 'add=1&way=import&source=file&step=adding&list=existing' },
  { headline: 'contacts added', name: 'add-done', query: 'add=1&way=import&source=file&step=done&list=existing' },
  { headline: 'could not be added', name: 'add-done-some-failed', query: 'add=1&way=import&source=file&step=done&fail=some' },
  { headline: 'contacts added', name: 'add-done-no-list', query: 'add=1&way=paste&step=done' },
]

// ADD_CONTACTS_ONLY=name,name reruns a few screens while a picture is being fixed.
const only = process.env.ADD_CONTACTS_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? []
const screens = only.length > 0 ? SCREENS.filter((screen) => only.includes(screen.name)) : SCREENS
const flow = process.env.ADD_CONTACTS_FLOW !== '0'
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const screen of screens) {
      // A cold Vite pre-bundles on the first request, which can take a while once.
      await page.goto(`${FIXTURE}?${screen.query}`, { timeout: 300_000 })
      if (screen.where === 'menu') {
        if (width < 768) continue
        await page.getByRole('button', { name: 'Add to Contacts' }).click()
        await page.getByRole('menuitem', { name: screen.headline }).waitFor({ timeout: 60_000 })
      } else {
        const surface = screen.where === 'main' ? page.locator('main') : page.getByRole('dialog')
        await surface.getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 120_000 })
      }
      await page.waitForTimeout(250)
      await page.screenshot({ animations: 'disabled', fullPage: screen.where === 'main',
        path: resolve(output, `${screen.name}-${width}.png`) })
    }

    if (!flow) { await context.close(); continue }
    // One run through: paste text, find people, untick one, put the rest in a new list, open it.
    await page.goto(`${FIXTURE}?lists=3`, { timeout: 120_000 })
    await page.getByRole('button', { name: 'Add contacts' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: 'Paste text' }).click()
    await dialog.getByRole('textbox', { name: 'Text with people in it' }).fill('Jana Nováková, Acme, jana@acme.cz')
    await dialog.getByRole('button', { name: 'Find contacts' }).click()
    await dialog.getByText('people found in the text', { exact: false }).waitFor({ timeout: 60_000 })
    const first = dialog.getByRole('checkbox').first()
    await first.uncheck()
    await dialog.getByRole('combobox', { name: 'Add to list' }).selectOption('__new__')
    await dialog.getByRole('textbox', { name: 'List name' }).fill('Workshop guests')
    await dialog.getByRole('button', { name: /^Add \d+ to Workshop guests$/ }).click()
    await dialog.getByText('contacts added', { exact: false }).waitFor({ timeout: 60_000 })
    await dialog.getByText('They are in Workshop guests.', { exact: true }).waitFor()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `flow-done-${width}.png`) })
    await dialog.getByRole('button', { name: 'Open Workshop guests' }).click()
    await page.locator('main').getByText('Workshop guests', { exact: true }).first().waitFor()
    if (width >= 768) {
      assert.equal(await page.getByRole('link', { name: /Workshop guests/ }).count(), 1, 'the new list is in the sidebar')
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Add contacts pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Tables over mock data (./fixture.tsx), in every state of every
 * screen the section tranche built, at 1280 and 390 px: the list's four
 * states and its help rail, New table, Table settings, Recently deleted and
 * the table page's frame. Each screen must draw its key words without a page
 * error; then the journeys a person makes through them are clicked through.
 * Run with `pnpm --filter @nessie/admin test:e2e:tables`; it is not run in CI.
 * A built preview needs `NESSIE_TABLES_E2E_FIXTURE=1` at build time.
 */
const output = resolve(process.env.TABLES_SHOTS_DIR ?? resolve(homedir(), '.nessie/testing/tables'))
const FIXTURE = `${ADMIN_URL}/e2e/tables/index.html`
const VIEW = '7c000000-0000-4000-8000-000000000001'

const SCREENS = [
  { name: 'list-first', query: 'list=first', words: ["Keep your team's lists in tables", 'Import a spreadsheet or CSV',
    'Start an empty table', 'What you can do with one', 'Export to Excel whenever you need it.'] },
  { name: 'list-first-deleted', query: 'list=firstDeleted', words: ['Start an empty table', 'Recently deleted'] },
  { name: 'list-returning', query: 'list=returning', words: ['Venues', 'One venue we might sell to', '4,340',
    'Whole team', 'Riverside events', 'Scout ·', 'Recently deleted'], wideWords: ['Who can use it', 'Last changed'] },
  { name: 'list-many', query: 'list=many', words: ['Lighthouses'], placeholder: 'Find a table by name' },
  { name: 'list-creating', query: 'list=creating', words: ['Getting Tables ready for your team…',
    'This takes a few seconds, once.'] },
  { name: 'list-failed', query: 'list=failed', words: ["We couldn't create your table", 'Nothing was lost.', 'Try again'],
    absent: ['Tell whoever runs this Nessie'] },
  { name: 'list-failed-admin', query: 'list=failed&failureCode=1&admin=1', words: ['Tell whoever runs this Nessie',
    'permission'] },
  { name: 'list-help', query: 'list=returning', words: ['What a table is', 'Tables and spreadsheets', 'Who can use a table',
    'Working with an agent', 'Where it is kept'], desktopOnly: true },
  { name: 'new-table', query: 'list=returning&open=New table', words: ['What is one row?', 'Who can see and change it',
    'Everyone in your team, and their agents, can see and change it.', 'Only one project', 'Create table'] },
  { name: 'bin', query: 'page=deleted&bin=some', words: ['Recently deleted', 'Old leads', 'Restore'],
    absent: ['Delete all for good'] },
  { name: 'bin-admin', query: 'page=deleted&bin=some&admin=1', words: ['Old leads', 'Delete all for good'] },
  { name: 'bin-empty', query: 'page=deleted&bin=empty', words: ['No table has been deleted in the last 30 days.'] },
  { name: 'table', query: 'page=table', words: ['Venues', 'One venue we might sell to', 'All rows', 'To research',
    'Filter', 'Sort', '4,340 rows'], wideWords: ['Add row', 'Ask a question', 'Columns', 'Summarise'],
    placeholder: 'Search this table' },
  { name: 'table-view', query: `page=table&view=${VIEW}`, words: ['To research', 'Filter · 1', 'Save as a view'] },
  { name: 'table-plain', query: 'page=table&tableId=plain', words: ['Tasting notes', 'All rows', '0 rows'] },
  { name: 'table-settings', query: 'page=table&open=More', then: 'Table settings', words: ['Table settings',
    'What is one row?', 'For agents', 'Delete table'] },
  { name: 'table-delete', query: 'page=table&open=More', then: 'Delete table', words: ['Venues', 'and its 4,340 rows?',
    'It can be restored for 30 days from Recently deleted.'] },
  { name: 'table-deleted', query: 'page=table&table=deleted', words: ['This table was deleted', 'by Asha Vellacott',
    'then it is deleted for good.', 'Restore table'] },
  { name: 'table-missing', query: 'page=table&table=missing', words: ['404'] },
  { name: 'table-error', query: 'page=table&table=error', words: ["Tables can't be reached just now."] },
]

const admin = await startAdmin({ reuseExisting: true })
const browser = await launchBrowser()
const see = (page, text) => page.locator('main').getByText(text, { exact: false }).locator('visible=true').first()
  .waitFor({ timeout: 60_000 })
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const screen of SCREENS) {
      if (screen.desktopOnly && width === 390) continue
      await page.goto(`${FIXTURE}?${screen.query}`, { timeout: 90_000 })
      if (screen.then) {
        await page.getByRole('menuitem', { name: screen.then }).click({ timeout: 60_000 })
      }
      for (const words of [...screen.words, ...width === 1280 ? screen.wideWords ?? [] : []]) await see(page, words)
      if (screen.placeholder) await page.locator(`main input[placeholder="${screen.placeholder}"]:visible`).first().waitFor()
      for (const words of screen.absent ?? []) {
        assert.equal(await page.getByText(words, { exact: false }).count(), 0, `${screen.name}: ${words}`)
      }
      // The arrival motion holds the body back for a moment; wait it out before the picture.
      await page.waitForTimeout(300)
      await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `${screen.name}-${width}.png`) })
    }
    assert.deepEqual(errors, [], `page errors at ${width}px`)
    await context.close()
  }

  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const page = await context.newPage()
  const create = async (query) => {
    await page.goto(`${FIXTURE}?${query}`)
    await page.getByRole('button', { name: 'Start an empty table' }).click()
    await page.getByLabel('Name').fill('Harbour stalls')
    await page.getByLabel('What is one row?').fill('One stall on the quay')
    await page.getByRole('button', { name: 'Create table' }).click()
  }
  // The first table opens on its own page with the three starter columns asked for.
  await create('list=first&create=ok')
  await page.locator('main[data-fixture-path="/tables/7b000000-0000-4000-8000-000000000007"]').waitFor()
  await see(page, 'Harbour stalls')
  // While the database is being made the list waits in words and tries again by itself.
  await create('list=first&create=preparing')
  await see(page, 'Getting Tables ready for your team…')
  await page.locator('main[data-fixture-path="/tables/7b000000-0000-4000-8000-000000000007"]').waitFor({ timeout: 30_000 })
  assert.equal(await page.evaluate(() => window.tablesFixture.creates()), 3)
  // A database that cannot be reached is the failure screen, never a server sentence.
  await create('list=first&create=unavailable')
  await see(page, "We couldn't create your table")
  assert.equal(await page.getByText('Refused by the Tables fixture').count(), 0)
  // A refusal the person can act on stays in the dialog, in the interface's own words.
  await create('list=first&create=refused')
  await see(page, 'Your team has as many tables as it can hold.')
  // A project's table is offered only with a project chosen.
  await page.goto(`${FIXTURE}?list=returning&open=New table`)
  await page.getByText('Only one project', { exact: true }).click()
  await page.getByLabel('Project').waitFor()
  // Widening a project's table to the whole team is said first.
  await page.goto(`${FIXTURE}?page=table&tableId=plain&open=More`)
  await page.getByRole('menuitem', { name: 'Table settings' }).click()
  await page.getByText('Whole team', { exact: true }).first().click()
  await see(page, 'Everyone in Harbour Lane Sales will be able to see and change this table.')
  // A view is kept in the address, and All rows clears it.
  await page.goto(`${FIXTURE}?page=table`)
  await page.getByRole('tab', { name: 'To research' }).click()
  await page.locator('main[data-fixture-search*="view="]').waitFor()
  await see(page, 'Filter · 1')
  await page.getByRole('tab', { name: 'All rows' }).click()
  await page.getByRole('button', { name: 'Filter', exact: true }).waitFor()
  // Delete all for good asks twice.
  await page.goto(`${FIXTURE}?page=deleted&bin=some&admin=1`)
  await page.getByRole('button', { name: 'Delete all for good' }).click()
  await see(page, 'Delete 1 table for good?')
  await page.getByRole('button', { name: 'Continue' }).click()
  await see(page, "This can't be undone.")
  await page.getByRole('button', { name: 'Delete for good' }).click()
  await see(page, 'No table has been deleted in the last 30 days.')
  // A deleted table is restored where it is read.
  await page.goto(`${FIXTURE}?page=table&table=deleted`)
  await page.getByRole('button', { name: 'Restore table' }).click()
  await page.getByTestId('table-screen').waitFor()
  await context.close()
  console.log(`Tables pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

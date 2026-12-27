#!/usr/bin/env node
// Tables against a real API, a real Postgres and the mock model: one person's
// first table, from the first-time screen to History. Local only, never in CI.
//
//   DATABASE_URL=<throwaway migrated database> node admin/e2e/tables/run-real.mjs
//
// The role in DATABASE_URL must be allowed to create databases and roles: the
// team's database is made on the same server, on the first table. The run
// writes the names of the main database and of every team database it made to
// `<TABLES_SHOTS_DIR>/real-created.json`, so whoever runs it drops exactly
// those, by name (docs/testing/focused-gates/tables.md → "Real journey").
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import { PrismaClient } from '@prisma/client'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { call } from '../spreadsheets/lib/seed.mjs'

const output = resolve(process.env.TABLES_SHOTS_DIR ?? resolve(homedir(), '.nessie/testing/tables'))
const MOCK_PORT = Number(process.env.TABLES_REAL_MOCK_PORT ?? 5799)
const TOWNS = ['Hollowmere', 'Saltwick', 'Brackenford', 'Fennow Cross']
const CATEGORIES = ['Food', 'Drink', 'Events']
const ROWS = 300

/** A CSV of demo venues: a heading row and `ROWS` rows, or the same rows with no heading row. */
const venuesCsv = ({ headings, rows, from = 1 }) => [
  ...headings ? ['Name,Town,Category,Seats'] : [],
  ...Array.from({ length: rows }, (_, index) => {
    const n = from + index
    return `Venue ${n},${TOWNS[n % TOWNS.length]},${CATEGORIES[n % CATEGORIES.length]},${20 + (n % 40) * 5}`
  }),
].join('\n')

/**
 * The model's one draft: the venues in Saltwick. Town is imported as a Choice (four repeating values), so the
 * draft compares the choice's code. The question's words are the model's to read, not this script's.
 */
const DRAFT = JSON.stringify({ query: { version: '0', mode: 'records', from: 'venues', take: 200,
  where: { kind: 'predicate', field: 'town', op: 'eq', value: 'saltwick' } } })

const see = (page, text) => page.locator('body').getByText(text, { exact: false }).locator('visible=true').first()
  .waitFor({ timeout: 60_000 })
const shot = async (page, name) => {
  await page.waitForTimeout(300)
  await page.screenshot({ animations: 'disabled', path: resolve(output, `real-${name}-1280.png`) })
}
const cell = (page, row, col) => page.locator(`[role="gridcell"][data-row="${row}"][data-col="${col}"]`)
/** The grid has drawn its rows, and is not showing that it could not load them. */
const rowsShown = async (page, label) => {
  await cell(page, 0, 0).waitFor({ timeout: 60_000 })
  assert.equal(await page.getByText("We couldn't load these rows.").count(), 0, `${label}: the grid's rows load`)
}

const signIn = async (api) => {
  const bootstrapToken = readBootstrapToken(api)
  if (!bootstrapToken) throw new Error('the database already has a person: run against a fresh migrated database')
  const result = await call('/api/auth/bootstrap', { method: 'POST', body: { bootstrapToken,
    displayName: 'Asha Vellacott', email: 'tables-real@example.test', password: 'tables-real-password' } })
  return result.token
}

/** Upload a CSV on the import screen and import it as it is proposed, the first row as headings or not. */
const importCsv = async (page, { name, csv, headings, rows }) => {
  await page.goto(`${ADMIN_URL}/knowledge-base/tables/import`)
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await see(page, 'Check the columns')
  if (!headings) {
    await page.getByRole('switch', { name: 'The first row is the headings' }).click()
  }
  const start = page.getByRole('button', { name: `Import ${rows.toLocaleString('en-GB')} rows` })
  await start.waitFor({ timeout: 60_000 })
  await shot(page, headings ? 'import-columns' : 'import-columns-headingless')
  await start.click()
  await see(page, `${rows.toLocaleString('en-GB')} rows imported`)
  await shot(page, headings ? 'import-done' : 'import-done-headingless')
}

const journey = async (page, token, steps) => {
  const step = async (name, run) => {
    try {
      await run()
      steps.push(`${name}: ok`)
    } catch (error) {
      steps.push(`${name}: FAILED ${String(error?.message ?? error).split('\n')[0]}`)
      await page.screenshot({ fullPage: true, path: resolve(output, `real-${name}-failed.png`) }).catch(() => {})
      throw error
    }
  }
  const tables = async () => call('/api/v1/tables', { token })
  await step('first-time', async () => {
    await page.goto(`${ADMIN_URL}/tables`)
    await see(page, "Keep your team's lists in tables")
    assert.equal(await page.getByText('Recently deleted').count(), 0, 'no bin on a team with no database')
    assert.equal((await tables()).database, 'none', 'opening Tables made no database')
    await shot(page, 'first-time')
  })
  await step('first-table', async () => {
    await page.getByRole('button', { name: 'Start an empty table' }).click()
    await page.getByRole('textbox', { name: /^Name\b/ }).fill('Harbour stalls')
    await page.getByLabel('What is one row?').fill('One stall on the quay')
    await page.getByRole('button', { name: 'Create table' }).click()
    await page.getByTestId('table-screen').waitFor({ timeout: 120_000 })
    await see(page, 'Harbour stalls')
    assert.equal((await tables()).database, 'ready', 'the first table made the team database')
    await shot(page, 'first-table')
  })
  await step('save-first-row-on-blur', async () => {
    const name = 'North quay lantern'
    await page.getByTestId('grid-no-rows').getByRole('button', { name: 'Add row', exact: true }).click()
    const editor = cell(page, 0, 0).getByRole('textbox', { name: 'Name', exact: true })
    await editor.fill(name)
    const [save] = await Promise.all([
      page.waitForResponse(response => /\/api\/v1\/tables\/[^/]+\/rows$/.test(new URL(response.url()).pathname)
        && response.request().method() === 'POST' && response.request().postDataJSON().mode === 'update'),
      page.getByRole('button', { name: 'Filter', exact: true }).click(),
    ])
    assert.ok(save.ok())
    assert.equal((await save.json()).data.accepted, 1, 'leaving Name saves the first row')
    await editor.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Add a condition' }).first().click()
    await page.getByLabel('Column', { exact: true }).selectOption('name')
    const value = page.getByLabel('Value', { exact: true })
    await value.fill('Missing lantern')
    await page.getByTestId('grid-no-match').waitFor()
    await value.fill(name)
    await cell(page, 0, 0).getByText(name, { exact: true }).waitFor()
    await see(page, '1 of 1 row')
    await page.reload()
    await cell(page, 0, 0).getByText(name, { exact: true }).waitFor()
  })
  await step('import', () => importCsv(page, { name: 'venues.csv', csv: venuesCsv({ headings: true, rows: ROWS }),
    headings: true, rows: ROWS }))
  await step('import-headingless', () => importCsv(page, { name: 'more venues.csv', headings: false, rows: 40,
    csv: venuesCsv({ headings: false, rows: 40, from: 1001 }) }))
  const listed = await tables()
  const venues = listed.tables.find((table) => table.key === 'venues')
  const more = listed.tables.find((table) => table.key === 'more_venues')
  await step('headingless-kept-first-row', async () => {
    assert.equal(more?.rowCount, 40, 'the first row of a file without headings is a row')
    const first = await call(`/api/v1/tables/${more.id}/query`, { method: 'POST', token, body: { version: '0',
      mode: 'records', from: 'more_venues', take: 1,
      where: { kind: 'predicate', field: 'column_1', op: 'eq', value: 'Venue 1001' } } })
    assert.equal(first.total, 1, 'Venue 1001, the file\'s first row, is in the table')
  })
  const open = () => page.goto(`${ADMIN_URL}/knowledge-base/tables/${venues.id}`)
  await step('filter', async () => {
    assert.equal(venues?.rowCount, ROWS)
    await open()
    await page.getByRole('button', { name: 'Filter', exact: true }).click()
    await page.getByRole('button', { name: 'Add a condition' }).first().click()
    await page.getByLabel('Column', { exact: true }).selectOption('town')
    // Town came in as a Choice, so its value is picked from the file's own towns.
    await page.getByLabel('Value', { exact: true }).selectOption({ label: 'Saltwick' })
    await see(page, `75 of ${ROWS} rows`)
    await shot(page, 'filter')
  })
  await step('summarise', async () => {
    await open()
    await page.getByRole('button', { name: 'Summarise', exact: true }).click()
    await page.getByRole('button', { name: 'Add a column to group by' }).click()
    await page.getByLabel('Group by', { exact: true }).selectOption('town')
    await see(page, 'Showing a summary.')
    await see(page, '4 groups')
    await shot(page, 'summarise')
  })
  await step('ask', async () => {
    await open()
    await page.getByRole('button', { name: 'Ask a question' }).locator('visible=true').first().click()
    await page.getByLabel('Your question').fill('Which venues are in Saltwick?')
    await page.getByTestId('ask-submit').click()
    await see(page, 'This will show the rows where Town is')
    await shot(page, 'ask-read-back')
    await page.getByTestId('ask-run').click()
    await see(page, `75 of ${ROWS} rows`)
    await shot(page, 'ask-run')
  })
  await step('edit-cell', async () => {
    await open()
    await cell(page, 0, 0).dblclick()
    const editor = page.getByTestId('cell-editor').locator('input, textarea').first()
    await editor.fill('Quayside Rooms')
    await editor.press('Enter')
    await cell(page, 0, 0).getByText('Quayside Rooms').waitFor()
    const read = await call(`/api/v1/tables/${venues.id}/query`, { method: 'POST', token, body: { version: '0',
      mode: 'records', from: 'venues', take: 5, where: { kind: 'predicate', field: 'name', op: 'eq',
        value: 'Quayside Rooms' } } })
    assert.equal(read.total, 1, 'the edit is in the database')
    await shot(page, 'edit-cell')
  })
  await step('delete-and-restore-row', async () => {
    await open()
    await cell(page, 1, 0).hover()
    await page.getByLabel('Select row 2', { exact: true }).check()
    await page.getByRole('button', { name: 'Delete 1 row' }).click()
    await see(page, '1 row deleted.')
    await see(page, `${(ROWS - 1).toLocaleString('en-GB')} rows`)
    await page.goto(`${ADMIN_URL}/knowledge-base/tables/${venues.id}`)
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'History' }).click()
    await page.getByTestId('history-entry').filter({ hasText: 'deleted 1 row' })
      .getByRole('button', { name: 'Restore' }).click()
    await see(page, 'Restored.')
    await page.keyboard.press('Escape')
    await rowsShown(page, 'after a restore')
    await shot(page, 'restored')
    const after = (await tables()).tables.find((table) => table.id === venues.id)
    assert.equal(after.rowCount, ROWS, 'the row is back')
  })
  await step('export', async () => {
    await open()
    await rowsShown(page, 'before export')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Export' }).click()
    await see(page, 'The whole table')
    await page.getByText('CSV', { exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    const file = await (await download).path()
    const lines = (await readFile(file, 'utf8')).trim().split(/\r?\n/)
    assert.equal(lines.length, ROWS + 1, 'a heading row and every row')
  })
  await step('history', async () => {
    await open()
    await rowsShown(page, 'before history')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'History' }).click()
    for (const words of ['Asha Vellacott imported 300 rows', 'Asha Vellacott deleted 1 row',
      'Asha Vellacott restored 1 row', 'Quayside Rooms']) await see(page, words)
    await shot(page, 'history')
  })
}

/** The databases this run made: the main one and each team's, by name, for the caller to drop. */
const recordCreated = async () => {
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl() } } })
  try {
    const teams = await prisma.teamDatabase.findMany({ select: { databaseName: true, roleName: true } })
    const main = new URL(databaseUrl()).pathname.slice(1)
    await writeFile(resolve(output, 'real-created.json'), JSON.stringify({ main, teams }, null, 2))
    return { main, teams }
  } finally {
    await prisma.$disconnect()
  }
}

const main = async () => {
  if (!databaseUrl()) throw new Error('run-real needs DATABASE_URL: a fresh migrated database it may own')
  await mkdir(output, { recursive: true })
  process.env.NESSIE_RATE_LIMIT_LOGIN_IP_MAX ??= '200'
  process.env.NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX ??= '200'
  const scenario = parseScenario({ name: 'tables-real-draft', turns: [{ text: DRAFT }], utility: { text: DRAFT } })
  const mock = await createMockLlmServer({ host: '127.0.0.1', port: MOCK_PORT, scenario })
  process.env.NESSIE_MODEL_BASE_URL = `http://127.0.0.1:${MOCK_PORT}/v1`
  let api = null
  let admin = null
  let browser = null
  const steps = []
  try {
    api = await startApi({ reuseExisting: false })
    admin = await startAdmin({ reuseExisting: false })
    console.log(`tables real journey: API ${API_URL}, admin ${ADMIN_URL}, model ${process.env.NESSIE_MODEL_BASE_URL}`)
    const token = await signIn(api)
    browser = await launchBrowser()
    const context = await browser.newContext({ acceptDownloads: true, locale: 'en-GB',
      viewport: { height: 900, width: 1280 } })
    await context.addInitScript(([key, value]) => { window.localStorage.setItem(key, value) },
      ['nessie.admin.token', token])
    const page = await context.newPage()
    await journey(page, token, steps).catch(() => { process.exitCode = 1 })
  } finally {
    console.log(steps.join('\n'))
    const created = await recordCreated().catch((error) => ({ error: String(error) }))
    console.log(`created: ${JSON.stringify(created)}`)
    await browser?.close()
    await stopProcess(admin)
    await stopProcess(api)
    await mock.close()
  }
}

await main()

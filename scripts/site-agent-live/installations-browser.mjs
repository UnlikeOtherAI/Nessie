// Manual-only browser regression over the actual shared DataTable, without an admin build or a live session.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { findInstallationRow } from './installations.mjs'

if (process.env.CI) throw new Error('MANUAL_ONLY')
const root = fileURLToPath(new URL('../../', import.meta.url))
const directory = process.env.SITE_AGENT_LIVE_BROWSER_EVIDENCE_DIR
if (!directory) throw new Error('Set SITE_AGENT_LIVE_BROWSER_EVIDENCE_DIR outside worktrees.')
const inside = relative(root, resolve(directory))
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))
  || resolve(directory).split(/[\\/]/).includes('.worktrees')) throw new Error('Unsafe browser evidence directory')
await mkdir(directory, { recursive: true })
const admin = createRequire(new URL('../../admin/package.json', import.meta.url))
const React = admin('react')
const { renderToStaticMarkup } = admin('react-dom/server')
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { createInstance } = admin('i18next')
globalThis.React = React
const { DataTable } = await import('../../admin/src/components/shared/DataTable.tsx')
const name = 'Nessie Help', origin = 'https://app.example.test'
const rows = [{ id: 'wrong-origin', name, frontendOrigin: `${origin}.other.test` },
  { id: 'wrong-name', name: 'Other help', frontendOrigin: origin }, { id: 'exact', name, frontendOrigin: origin }]
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }) })
try {
  for (const language of ['en-GB', 'cs']) {
    const copy = JSON.parse(await readFile(resolve(root, `admin/src/i18n/locales/${language}/siteAgents.json`), 'utf8'))
    const common = JSON.parse(await readFile(resolve(root, `admin/src/i18n/locales/${language}/common.json`), 'utf8'))
    const i18n = createInstance()
    await i18n.use(initReactI18next).init({ lng: language, resources: { [language]: { common } }, defaultNS: 'common' })
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 390 })
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const render = async (records) => {
        const table = React.createElement(DataTable, { label: copy.title, expandable: false, stackBelowSm: true,
          columns: [{ key: 'name', header: copy.name, render: (row) => row.name },
            { key: 'site', header: copy.site, render: (row) => row.frontendOrigin },
            { key: 'state', header: copy.status, render: () => copy.draftStatus }],
          onRowClick: () => {}, rowActionLabel: (row) => copy.open.replace('{{name}}', row.name),
          rowKey: (row) => row.id, rows: records })
        await page.setContent(`<meta charset="utf-8"><style>body{font:16px system-ui}td,th{padding:12px}</style>`
          + renderToStaticMarkup(React.createElement(I18nextProvider, { i18n }, table)))
        // Native hidden/block states reproduce the responsive heading without
        // bundling or reimplementing the product's table component or CSS.
        await page.locator('tbody td > span').evaluateAll((labels, width) => labels.forEach((label) => {
          label.hidden = width === 1280
          label.style.display = width === 1280 ? 'none' : 'block'
        }), width)
        for (const [index, record] of records.entries()) await page.locator('tbody > tr').nth(index)
          .getByRole('button').evaluate((button, id) => button.addEventListener('click', () => {
            document.body.dataset.opened = id
          }), record.id)
      }
      const select = () => findInstallationRow(page.getByRole('table', { name: copy.title }),
        { name, origin, nameHeader: copy.name, originHeader: copy.site })
      try {
        await render(rows)
        assert.equal(await page.getByRole('row').filter({ has: page.getByText(origin, { exact: true }) }).count(), 0,
          'The real responsive heading must reproduce the old exact-text miss')
        const row = await select()
        assert.ok(row, 'The existing exact installation must be reused')
        await row.getByRole('button', { name: copy.open.replace('{{name}}', name), exact: true }).click()
        assert.equal(await page.locator('body').getAttribute('data-opened'), 'exact')
        await page.screenshot({ path: resolve(directory, `installation-reuse-${language}-${width}.png`) })
        await render(rows.slice(0, 2))
        assert.equal(await select(), null, 'A name/origin pair split across two rows must not match')
        await render([...rows, { ...rows[2], id: 'duplicate' }])
        await assert.rejects(select(), { code: 'AMBIGUOUS_INSTALLATION' })
        assert.equal(await page.locator('body').getAttribute('data-opened'), null)
        assert.deepEqual(errors, [])
      } finally { await page.close() }
    }
  }
  console.log(`Actual DataTable installation reuse, exact identity and duplicate refusal passed: ${directory}`)
} finally { await browser.close() }

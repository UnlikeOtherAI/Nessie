import assert from 'node:assert/strict'

export async function verifyStatementPeriod(page, origin) {
  const reports = origin + '/finance/live/cash/reports'
  await page.goto(reports + '?view=accounting&from=2026-02-01&until=2026-02-28', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /^Filters/ }).press('Enter')
  const filters = page.getByRole('dialog', { name: 'Filters' })
  const from = filters.getByLabel(/^From/)
  const through = filters.getByLabel(/^Through/)
  const apply = page.getByRole('button', { name: 'Apply period', exact: true })
  await from.fill('2026-02-02')
  await through.fill('2026-02-27')
  await apply.focus()
  const button = await apply.elementHandle()
  const changedRange = url => url.searchParams.get('from') === '2026-02-02' && url.searchParams.get('until') === '2026-02-27'
  const [report] = await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/v1/finance/general-ledger/reports' && changedRange(url)
    }),
    page.waitForURL(changedRange),
    page.keyboard.press('Enter'),
  ])
  assert.equal(report.status(), 200)
  assert.ok(await button.evaluate(node => node === document.activeElement))
  assert.equal(await from.inputValue(), '2026-02-02')
  assert.equal(await through.inputValue(), '2026-02-27')
}

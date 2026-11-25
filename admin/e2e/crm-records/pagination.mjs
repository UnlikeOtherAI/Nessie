import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCrmFixture } from './fixtures.mjs'

const path = '/comms/businesses'

const walk = async (browser, width) => {
  const fixture = createCrmFixture('deepcrm', { businessCount: 100 })
  const context = await browser.newContext({ viewport: { width, height: 844 } })
  await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token'))
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  const business = (number) => page.getByRole('link', { name: `Example Business ${number}`, exact: true })
  const next = page.getByRole('button', { name: 'Next page' })
  const previous = page.getByRole('button', { name: 'Previous page' })
  const pageSize = page.getByLabel('Items per page')
  const search = page.getByRole('searchbox', { name: 'Search businesses' })
  const state = page.getByRole('combobox', { name: 'Show records' })
  try {
    await page.goto(`${adminUrl}${path}`)
    await business('001').waitFor()
    assert(await next.isEnabled(), 'The selected team has a second page')
    const footer = await next.boundingBox()
    assert(footer && footer.x >= 0 && footer.y >= 0 && footer.x + footer.width <= width
      && footer.y + footer.height <= 844, 'The pager must be reachable without scrolling the table')
    await business('025').scrollIntoViewIfNeeded()
    assert.deepEqual(await next.boundingBox(), footer, 'Scrolling rows moved the pager')

    await next.click()
    await business('026').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('cursor'), 'businesses:25')
    await page.reload()
    await business('026').waitFor()
    await next.click()
    await business('051').waitFor()
    await next.click()
    await business('100').waitFor({ state: 'attached' })
    assert(await next.isDisabled())
    await previous.click()
    await business('051').waitFor()
    assert.equal(await business('100').count(), 0)

    await search.fill('100')
    await business('100').waitFor()
    assert.equal(new URL(page.url()).searchParams.has('cursor'), false)
    await next.waitFor({ state: 'hidden' })
    await search.clear()
    await business('001').waitFor()
    await next.click()
    await business('026').waitFor()
    await state.selectOption('deleted')
    await business('026').waitFor({ state: 'hidden' })
    assert.equal(new URL(page.url()).searchParams.has('cursor'), false)
    await state.selectOption('active')
    await business('001').waitFor()

    await pageSize.selectOption('50')
    await business('050').waitFor({ state: 'attached' })
    await next.click()
    await business('051').waitFor()
    await page.goto(`${adminUrl}${path}?team=${fixture.ids.team}&page=1&cursor=businesses%3A25&limit=25`)
    await business('026').waitFor()
    await previous.click()
    await business('001').waitFor()
    await page.goto(`${adminUrl}${path}?scope=${fixture.ids.otherTeam}&page=1&cursor=businesses%3A25&limit=25`)
    await business('001').waitFor()
    assert.equal(await business('026').count(), 0, 'A cursor from another team advanced the directory')
    console.log(`PASS Businesses pagination at ${width}px`)
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  const admin = await startAdmin({ workspaceSources: true })
  try {
    await warmAdmin(browser, path)
    for (const width of [1280, 390]) await walk(browser, width)
  } finally { await admin.stop() }
} finally { await browser.close() }

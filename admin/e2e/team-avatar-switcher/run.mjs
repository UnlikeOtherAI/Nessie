import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'

// The team switcher after a team avatar upload, in the real admin with only its HTTP boundary
// answered here. Public reads must revalidate old browser-cache entries, and a slow
// current-team relay must not flash the public fallback before the uploaded logo.
const OUTPUT = resolve(REPO_ROOT, 'e2e/screenshots/team-avatar-switcher')
const PUBLIC = 'https://uoa.test/teams'
const team = (teamId, label, active = false) => ({
  organizationId: 'uoa-org-piano', teamId, label, orgName: 'Piano', active,
  avatarImageUrl: `${PUBLIC}/${teamId}/avatar?size=128`,
})
const ACTIVE = team('uoa-team-hugo', 'Hugo_org', true)
const OTHER = team('uoa-team-general', 'General')
const picture = (fill, stripes = false) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">`
  + `<rect width="64" height="64" fill="${fill}"/>`
  + (stripes ? '<path d="M0 16L16 0M0 40L40 0M0 64L64 0M24 64L64 24M48 64L64 48" stroke="#fff" stroke-width="6"/>' : '')
  + '</svg>'

const SCENARIOS = [
  // An uploaded picture comes through the relay at once, in place of the cached public one.
  { name: 'uploaded', source: 'uploaded', activeBlob: true },
  // A generated relay answer yields to the public URL, so every row keeps one style.
  { name: 'generated', source: 'generated', activeBlob: false },
  { name: 'hugo-inactive', source: 'uploaded', activeBlob: true, hugoInactive: true },
]

const imageSource = (locator) => locator.locator('img').first().getAttribute('src')

const run = async (browser, scenario, width) => {
  const active = scenario.hugoInactive ? { ...OTHER, active: true } : ACTIVE
  const other = scenario.hugoInactive ? { ...ACTIVE, active: false } : OTHER
  const fixture = createSidebarMenuFixtures({
    session: (account) => ({
      ...account,
      auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
      uoaTeams: [active, other],
    }),
  })
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 844, width } })
  await context.addInitScript(() => window.localStorage.setItem('nessie.admin.token', 'team-avatar-fixture'))
  let releaseRelay
  const relayGate = new Promise((resolve) => { releaseRelay = resolve })
  await context.route('**/api/**', async (route) => {
    if (new URL(route.request().url()).pathname !== '/api/team/avatar') return fixture.respond(route)
    assert.ok(route.request().headers().authorization, 'the relay read stays authenticated')
    await relayGate
    return route.fulfill({
      body: picture(scenario.source === 'uploaded' ? '#facc15' : '#64748b'),
      contentType: 'image/svg+xml',
      headers: { 'x-uoa-avatar-source': scenario.source },
    })
  })
  await context.route(`${PUBLIC}/**`, (route) => {
    assert.equal(route.request().headers().authorization, undefined, 'public reads carry no bearer')
    return route.fulfill({
      body: picture('#facc15'), contentType: 'image/svg+xml',
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(300_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
  await page.routeWebSocket('**/api/activity*', (socket) => socket.onMessage(() => {}))
  try {
    const relayed = page.waitForResponse((response) => response.url().includes('/api/team/avatar'))
      .catch(() => null)
    await page.goto(`${ADMIN_URL}/`, { waitUntil: 'domcontentloaded' })
    const trigger = page.getByRole('button', { name: 'Switch team', exact: true })
    await trigger.waitFor()
    assert.equal(await trigger.locator('img').count(), 0, 'no stale image while the relay is pending')
    releaseRelay()
    await trigger.locator('img').first().waitFor()
    assert.ok(await relayed, 'the active team asked the relay')
    if (scenario.activeBlob) {
      await page.waitForFunction(() => document.querySelector('button[aria-label="Switch team"] img')
        ?.getAttribute('src')?.startsWith('blob:'))
    } else {
      // Let the relay's answer settle; a generated one must leave the public picture in place.
      await page.waitForTimeout(800)
      assert.ok((await imageSource(trigger))?.startsWith('data:image/svg+xml;base64,'))
    }

    await trigger.click()
    const activeRow = page.getByRole('button', { name: new RegExp(active.label) }).last()
    const otherRow = page.getByRole('button', { name: new RegExp(other.label) }).last()
    await otherRow.locator('img').first().waitFor()
    const activeSource = await imageSource(activeRow)
    assert.equal(activeSource?.startsWith('blob:'), scenario.activeBlob,
      `the active row draws ${scenario.activeBlob ? 'the relay' : 'the public URL'}: ${activeSource}`)
    const otherSource = await imageSource(otherRow)
    assert.ok(otherSource?.startsWith('data:image/svg+xml;base64,'), 'the other team draws revalidated bytes')
    assert.ok(Buffer.from(otherSource.split(',')[1], 'base64').toString().includes('#facc15'),
      'the inactive team draws its uploaded yellow logo')
    const before = await imageSource(trigger)
    await trigger.click()
    await trigger.click()
    assert.equal(await imageSource(trigger), before, 'opening the menu must not change the selected image')
    assert.deepEqual(errors, [], 'the page threw')
    await mkdir(OUTPUT, { recursive: true })
    await page.screenshot({ path: resolve(OUTPUT, `${scenario.name}-${width}.png`), animations: 'disabled' })
  } catch (error) {
    console.error('Browser errors:', errors)
    await mkdir(OUTPUT, { recursive: true })
    await page.screenshot({ path: resolve(OUTPUT, `${scenario.name}-${width}-failed.png`) }).catch(() => {})
    throw error
  } finally {
    releaseRelay()
    await context.close()
  }
}

const admin = await startAdmin({ reuseExisting: false })
let browser
let failed = 0
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) for (const scenario of SCENARIOS) {
    try {
      await run(browser, scenario, width)
      console.log(`ok    ${scenario.name}`)
    } catch (error) {
      failed += 1
      console.error(`FAIL  ${scenario.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
console.log(failed ? `${failed} failed` : `all passed; pictures in ${OUTPUT}`)
process.exit(failed ? 1 : 0)

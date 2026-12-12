import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'

const OUTPUT = resolve(REPO_ROOT, 'e2e/screenshots/team-avatar-switcher')
const PUBLIC = 'https://uoa.test/teams'
const team = (teamId, label, active = false) => ({
  organizationId: 'uoa-org-piano', teamId, label, orgName: 'Piano', active,
  avatarImageUrl: `${PUBLIC}/${teamId}/avatar?size=128&v=directory-old`,
})
const HUGO = team('uoa-team-hugo', 'Hugo_org')
const GENERAL = team('uoa-team-general', 'General')
const picture = (fill, stripes = false) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">`
  + `<rect width="64" height="64" fill="${fill}"/>`
  + (stripes ? '<path d="M0 16L16 0M0 40L40 0M0 64L64 0M24 64L64 24M48 64L64 48" stroke="#fff" stroke-width="6"/>' : '')
  + '</svg>'
const SCENARIOS = [
  { name: 'uploaded', active: HUGO, other: GENERAL },
  { name: 'generated', active: HUGO, other: GENERAL, generated: true },
  { name: 'hugo-inactive', active: GENERAL, other: HUGO },
]
const imageSource = (locator) => locator.locator('img').first().getAttribute('src')

const run = async (browser, scenario, width) => {
  const active = { ...scenario.active, active: true }
  const other = scenario.other
  const fixture = createSidebarMenuFixtures({
    session: (account) => ({ ...account,
      auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
      uoaTeams: [active, other],
    }),
  })
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 844, width } })
  await context.addInitScript(() => window.localStorage.setItem('nessie.admin.token', 'team-avatar-fixture'))
  let relayReads = 0
  await context.route('**/api/**', (route) => {
    // Hold the switch so the real pending-team card can be inspected before navigation.
    if (new URL(route.request().url()).pathname === '/api/auth/uoa/team') return
    if (new URL(route.request().url()).pathname === '/api/v1/identity/team/avatar') relayReads += 1
    return fixture.respond(route)
  })
  const images = new Map()
  await context.route(`${PUBLIC}/**`, (route) => {
    assert.equal(route.request().headers().authorization, undefined, 'public images carry no bearer')
    const url = new URL(route.request().url())
    assert.deepEqual([...url.searchParams.keys()].sort(), ['size', 'v'], 'only supported UOA parameters')
    const version = url.searchParams.get('v')
    assert.ok(version && version.length <= 64)
    // Model the old browser-cache address returning stripes. A fresh version
    // returns today's upload. No CORS header: production permits image embedding only.
    const stale = version === 'directory-old'
    const fill = stale ? '#111827' : scenario.generated ? '#64748b'
      : url.pathname.includes('uoa-team-hugo') ? '#facc15' : '#2563eb'
    images.set(url.toString(), fill)
    return route.fulfill({ body: picture(fill, stale), contentType: 'image/svg+xml' })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(300_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
  await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
  try {
    await page.goto(`${ADMIN_URL}/`, { waitUntil: 'domcontentloaded' })
    const trigger = page.getByRole('button', { name: 'Switch team', exact: true })
    await trigger.locator('img').first().waitFor()
    if (width === 1280) {
      const radii = await trigger.evaluate((button) => ({
        button: getComputedStyle(button).borderRadius,
        tile: getComputedStyle(button.querySelector('img').parentElement).borderRadius,
        buttonBounds: button.getBoundingClientRect().toJSON(),
        imageBounds: button.querySelector('img').getBoundingClientRect().toJSON(),
      }))
      assert.equal(radii.button, radii.tile, 'the team control outline follows its identity tile')
      assert.deepEqual(radii.buttonBounds, radii.imageBounds, 'the outline and picture occupy the same bounds')
    }
    await page.waitForFunction(() => [...document.querySelectorAll('button[aria-label="Switch team"] img')]
      .some((img) => img.complete && img.naturalWidth > 0))
    const before = await imageSource(trigger)
    assert.notEqual(new URL(before).searchParams.get('v'), 'directory-old')
    await trigger.evaluate((button) => {
      window.avatarTransitions = []
      new MutationObserver((changes) => {
        for (const change of changes) {
          if (change.type === 'attributes' || [...change.removedNodes].some((node) =>
            node.nodeType === 1 && (node.matches('img') || node.querySelector('img')))) {
            window.avatarTransitions.push(change.type)
          }
        }
      }).observe(button, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] })
    })
    await trigger.click()
    const activeRow = page.getByRole('button', { name: new RegExp(active.label) }).last()
    const otherRow = page.getByRole('button', { name: new RegExp(other.label) }).last()
    await otherRow.locator('img').first().waitFor()
    assert.equal(await imageSource(activeRow), before, 'the active row and trigger share one URL')
    const hugo = active.teamId === HUGO.teamId ? activeRow : otherRow
    const hugoSource = await imageSource(hugo)
    await page.waitForFunction((src) => [...document.images].some((img) =>
      img.src === src && img.complete && img.naturalWidth > 0), hugoSource)
    assert.equal(images.get(hugoSource), scenario.generated ? '#64748b' : '#facc15')
    await page.keyboard.press('Escape')
    await page.getByRole('menu', { name: 'Teams' }).waitFor({ state: 'hidden' })
    await trigger.click()
    await page.getByRole('menu', { name: 'Teams' }).waitFor()
    await page.waitForTimeout(300)
    assert.equal(await imageSource(trigger), before)
    assert.deepEqual(await page.evaluate(() => window.avatarTransitions), [], 'no image swap or blank flash')
    assert.equal(relayReads, 0, 'ordinary shell images do not alternate with a relay blob')
    assert.deepEqual(errors, [])
    await mkdir(OUTPUT, { recursive: true })
    await page.screenshot({ path: resolve(OUTPUT, `${scenario.name}-${width}.png`), animations: 'disabled' })
    const targetSource = await imageSource(otherRow)
    await otherRow.click()
    // The one waiting card, on the entry stage.
    const opening = page.locator('.entry-stage')
    await opening.getByRole('status').filter({ hasText: 'Opening your team…' }).waitFor()
    assert.equal(await imageSource(opening), targetSource, 'the loading card keeps the selected row image')
    await page.waitForFunction((src) => [...document.images].some((img) =>
      img.src === src && img.complete && img.naturalWidth > 0), targetSource)
    await page.screenshot({ path: resolve(OUTPUT, `${scenario.name}-opening-${width}.png`), animations: 'disabled' })
  } catch (error) {
    console.error('Browser errors:', errors)
    await mkdir(OUTPUT, { recursive: true })
    await page.screenshot({ path: resolve(OUTPUT, `${scenario.name}-${width}-failed.png`) }).catch(() => {})
    throw error
  } finally { await context.close() }
}

const admin = await startAdmin({ reuseExisting: false })
let browser
let failed = 0
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) for (const scenario of SCENARIOS) {
    try {
      await run(browser, scenario, width)
      console.log(`ok    ${scenario.name} ${width}px`)
    } catch (error) {
      failed += 1
      console.error(`FAIL  ${scenario.name} ${width}px: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
console.log(failed ? `${failed} failed` : `all passed; pictures in ${OUTPUT}`)
process.exit(failed ? 1 : 0)

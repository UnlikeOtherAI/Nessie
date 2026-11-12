/**
 * The dashboard visual journey: draws each design in `visual-designs.mjs` on
 * the real dashboard page, at a desktop and a phone width and in a light, a
 * warm and a dark theme, checks that nothing a reader came for is cut off, and
 * writes one full-height picture per case outside the checkout.
 *
 * Local and headless only (AGENTS.md → "UI tests must never run in CI").
 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createDashboardFixture, dashboardPath } from './fixtures.mjs'
import { VISUAL_DESIGNS } from './visual-designs.mjs'

const capture = process.argv.includes('--capture')

const evidenceDir = process.env.NESSIE_DASHBOARD_VISUALS_DIR
assert.ok(evidenceDir && isAbsolute(evidenceDir), 'NESSIE_DASHBOARD_VISUALS_DIR must be an absolute external path')
const output = resolve(evidenceDir)
const fromCheckout = relative(REPO_ROOT, output)
assert.ok(fromCheckout === '..' || fromCheckout.startsWith(`..${sep}`) || isAbsolute(fromCheckout),
  'Screenshot evidence must live outside the checkout')

const only = process.env.NESSIE_DASHBOARD_VISUAL_CASES?.split(',').map((name) => name.trim()).filter(Boolean)
// A baseline run draws a revision that predates the checks below, for a before picture.
const baseline = process.env.NESSIE_DASHBOARD_VISUALS_BASELINE === '1'
const THEMES = ['nessie', 'sandstone', 'midnight']
// 1440 is the twelve-column layout, 1100 the eight-column one a dashboard beside a
// conversation gets, 390 a phone.
const WIDTHS = [1440, 1100, 390]

// Every case is drawn and saved before the run fails, so a failure comes with its picture.
const failures = []
const check = (condition, message) => { if (!condition) failures.push(message) }

const server = await startAdmin()
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  if (capture) await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const [designName, design] of Object.entries(VISUAL_DESIGNS)) {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const name = `${designName}-${theme}-${width}`
        if (only && !only.some((filter) => name.includes(filter))) continue
        const fixture = createDashboardFixture({ design, theme })
        const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', deviceScaleFactor: 2 })
        await context.addInitScript((choice) => {
          localStorage.setItem('nessie.admin.token', 'dashboard-eval')
          localStorage.setItem('nessie.theme.choice', choice)
          localStorage.setItem('nessie.theme.applied', choice)
        }, theme)
        await context.route('**/api/**', fixture.respond)
        await context.routeWebSocket('**/api/activity*', fixture.connect)
        const page = await context.newPage()
        page.setDefaultTimeout(120_000)
        page.setDefaultNavigationTimeout(300_000)
        const errors = []
        page.on('pageerror', (error) => errors.push(String(error)))
        await page.goto(`${ADMIN_URL}${dashboardPath}`, { waitUntil: 'domcontentloaded' })
        const widgets = page.locator('[data-testid="dashboard-widget"]')
        await widgets.nth(design.widgets.length - 1).waitFor()
        // Charts are a lazy bundle; a settled page has drawn every plot it is going to.
        const charts = design.widgets.filter((entry) => !entry.state
          && ['timeseries', 'bar', 'donut', 'scatter'].includes(entry.spec.kind)).length
        if (baseline) await page.waitForTimeout(2_500)
        else {
          await page.waitForFunction((expected) =>
            document.querySelectorAll('[data-dashboard-plot]').length >= expected, charts)
        }
        await waitForStackSettled(page)
        await page.evaluate(() => document.fonts.ready)

        // Show the whole dashboard rather than its first screen.
        const extra = await page.evaluate(() => {
          let node = document.querySelector('.dashboard-canvas')
          while (node && node !== document.body) {
            if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) {
              return node.scrollHeight - node.clientHeight
            }
            node = node.parentElement
          }
          return 0
        })
        if (extra > 0) await page.setViewportSize({ width, height: 900 + extra })
        await waitForStackSettled(page)

        const report = await page.evaluate(() => {
          const inside = (inner, outer) => inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5
            && inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5
          return [...document.querySelectorAll('[data-testid="dashboard-widget"]')].map((card) => {
            const box = card.getBoundingClientRect()
            const value = card.querySelector('[data-testid="stat-value"]')
            const body = card.querySelector('[data-dashboard-widget-body]')
            const title = card.querySelector('[data-dashboard-widget-title]')
            const plot = card.querySelector('[data-dashboard-plot]')
            return {
              kind: card.getAttribute('data-widget-kind'), title: title?.textContent,
              titleVisible: title ? inside(title.getBoundingClientRect(), box) : false,
              // Whole: inside the room the card gives its content, and not cut to an ellipsis.
              valueVisible: value && body ? inside(value.getBoundingClientRect(), body.getBoundingClientRect())
                && value.scrollWidth <= value.clientWidth + 1 : value ? false : null,
              plotHeight: plot ? Math.round(plot.getBoundingClientRect().height) : null,
              overflowsPage: box.right > window.innerWidth + 0.5,
            }
          })
        })
        const before = failures.length
        check(report.length === design.widgets.length, `${name}: every widget is drawn`)
        for (const card of baseline ? [] : report) {
          check(card.titleVisible, `${name}: "${card.title}" shows its title`)
          check(card.valueVisible !== false, `${name}: "${card.title}" shows its whole number`)
          check(!card.overflowsPage, `${name}: "${card.title}" stays inside the page`)
          check(card.plotHeight === null || card.plotHeight >= 96,
            `${name}: "${card.title}" has a readable plot (${card.plotHeight}px)`)
        }
        if (capture) await page.screenshot({ animations: 'disabled', caret: 'hide', path: resolve(output, `${name}.png`) })
        check(errors.length === 0, `${name}: page errors ${JSON.stringify(errors)}`)
        await context.close()
        console.log(`${failures.length === before ? 'ok' : 'FAILED'} ${name}`)
      }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
assert.deepEqual(failures, [])

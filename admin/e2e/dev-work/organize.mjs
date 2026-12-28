import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const url = (theme, scenario, path = '/dev/work?source=t3') =>
  `${ADMIN_URL}/e2e/dev-work/index.html?${new URLSearchParams({ path, theme, organize: scenario })}`
const output = resolve(homedir(), '.nessie/testing/dev-work')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_DEV_WORK_E2E_FIXTURE: '1' } })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1440, 390]) for (const theme of ['daylight', 'midnight']) {
    const session = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB',
      viewport: { width, height: 900 } })
    try {
      const page = await session.newPage()
      page.on('pageerror', error => console.error('Dev browser fixture:', error.message))
      const main = page.locator('main')
      const picture = name => page.screenshot({ animations: 'disabled',
        path: resolve(output, `t3-groups-${name}-${width}-${theme}.png`) })
      const actions = () => main.getByRole('button', { name: 'Actions for Check webhook logs' }).click()
      await page.goto(url(theme, 'live'), { timeout: 120_000 })
      await main.getByRole('button', { name: 'Checkout rewrite', exact: false }).waitFor({ timeout: 90_000 })
      await main.getByText('Review checkout', { exact: true }).waitFor()
      await main.getByText('Update cart', { exact: true }).waitFor()
      // A folded project stays folded after a reload, on every machine, and never puts away who waits for the person.
      const project = page.getByRole('button', { name: /Checkout rewrite/ })
      await main.locator(project).click()
      for (const reloaded of [false, true]) {
        if (reloaded) await page.goto(url(theme, 'live'), { timeout: 120_000 })
        await main.getByText('Review checkout', { exact: true }).waitFor({ timeout: 90_000 })
        assert.equal(await main.locator(project).getAttribute('aria-expanded'), 'false')
        assert.equal(await main.getByText('Update cart', { exact: true }).count(), 0)
        assert.equal(await main.getByText('Check webhook logs', { exact: true }).count(), 1)
      }
      await main.getByText('Check webhook logs', { exact: true }).evaluate(row => row.scrollIntoView({ block: 'end' }))
      await picture('folded')
      await main.locator(project).click()
      await main.getByText('Update cart', { exact: true }).waitFor()
      await actions()
      await page.getByRole('menuitem', { name: 'Group' }).click()
      assert.equal(await page.getByRole('menu').evaluate(menu => Boolean(menu.closest('[data-nessie-private]'))), true)
      await page.getByRole('menuitemradio', { name: 'Checkout rewrite' }).click()
      const checkout = main.locator('section').filter({ has: page.getByRole('button', { name: /Checkout rewrite/ }) }).last()
      await checkout.getByText('Check webhook logs', { exact: true }).waitFor()
      await actions()
      await page.getByRole('menuitem', { name: 'Group' }).click()
      await page.getByRole('menuitemradio', { name: 'No group' }).click()
      await checkout.getByText('Check webhook logs', { exact: true }).waitFor({ state: 'hidden' })
      await actions()
      await page.getByRole('menuitem', { name: 'Group' }).click()
      await page.getByRole('menuitem', { name: 'New group…' }).click()
      const groupDialog = page.getByRole('dialog', { name: 'New group' })
      const nameField = groupDialog.getByRole('textbox', { name: 'Name' })
      await nameField.click({ button: 'right' })
      assert.equal(await page.getByRole('menu').count(), 0)
      await nameField.fill('Webhook investigation')
      await groupDialog.getByRole('button', { name: 'Create group' }).click()
      await main.getByRole('button', { name: /Webhook investigation/ }).waitFor()
      await actions()
      const pinStart = performance.now()
      await page.getByRole('menuitem', { name: 'Pin', exact: true }).click()
      await actions()
      await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click()
      const pinToUnpin = Math.round(performance.now() - pinStart)
      await actions()
      await page.getByRole('menuitem', { name: 'Pin', exact: true }).waitFor()
      console.log(`${width}px ${theme}: pin to unpin submitted in ${pinToUnpin}ms; stale pin stayed hidden.`)
      await page.getByRole('menuitem', { name: 'Snooze' }).click()
      await page.getByRole('menuitem', { name: 'In 3 hours' }).click()
      await main.getByText('Check webhook logs', { exact: true }).waitFor({ state: 'hidden' })
      await main.getByRole('button', { name: /Snoozed/ }).click()
      await actions()
      await page.getByRole('menuitem', { name: 'Wake now' }).click()
      await actions()
      await page.getByRole('menuitem', { name: 'Snooze' }).click()
      await page.getByRole('menuitem', { name: 'Pick a time…' }).click()
      const snoozeDialog = page.getByRole('dialog', { name: 'Snooze this session' })
      await snoozeDialog.getByRole('button', { name: 'Snooze', exact: true }).click()
      await actions()
      await page.getByRole('menuitem', { name: 'Wake now' }).click()
      await actions()
      await page.getByRole('menuitem', { name: /^Settle/ }).click()
      await main.getByText('Check webhook logs', { exact: true }).waitFor({ state: 'hidden' })
      await main.getByRole('button', { name: /^Settled/ }).click()
      await actions()
      await page.getByRole('menuitem', { name: 'Move back to active' }).click()
      await actions()
      await page.getByRole('menuitem', { name: 'Archive' }).click()
      await main.getByText('Saving…').waitFor()
      await main.getByText('Check webhook logs', { exact: true }).waitFor({ state: 'hidden' })
      await main.getByRole('button', { name: /Archived/ }).click()
      await actions()
      await page.getByRole('menuitem', { name: 'Restore' }).click()
      await main.getByText('Check webhook logs', { exact: true }).waitFor()
      await page.goto(url(theme, 'unsupported'), { timeout: 120_000 })
      await actions()
      assert.equal(await page.getByRole('menuitem', { name: /Group/ }).getAttribute('aria-disabled'), 'true')
      await page.getByText('Update T3 Code on Studio Mac').waitFor()
      assert.equal(await page.getByRole('menuitem', { name: 'Archive', exact: true }).count(), 0)
      for (const [scenario, message] of [
        ['offline', 'Studio Mac is offline. Try again when it is back online.'],
        ['unknown', 'No answer from Studio Mac'],
        ['lost', 'No answer from Studio Mac'],
      ]) {
        await page.goto(url(theme, scenario), { timeout: 120_000 })
        await actions()
        await page.getByRole('menuitem', { name: 'Archive' }).click()
        await page.getByText(message, { exact: true }).waitFor()
        await main.getByText('Check webhook logs', { exact: true }).waitFor()
      }
      await page.goto(url(theme, 'no-groups'), { timeout: 120_000 })
      await main.getByText('Check webhook logs', { exact: true }).waitFor()
      assert.equal(await main.getByRole('button', { name: /Checkout rewrite|No group/ }).count(), 0)
      await page.goto(url(theme, 'live', '/dev/work/10000000-0000-4000-8000-000000000002'), { timeout: 120_000 })
      await main.getByRole('button', { name: 'Actions for Implement column menu labels' }).click()
      for (const name of [/^Settle/, /^Archive/]) {
        const protectedAction = page.getByRole('menuitem', { name })
        assert.equal(await protectedAction.getAttribute('aria-disabled'), 'true')
        await protectedAction.getByText('NES-413 still uses it', { exact: true }).waitFor()
      }
      await page.keyboard.press('Escape')
      const superseded = () => main.getByRole('button', { name: 'Actions for Superseded column menu session' }).click()
      await superseded()
      await page.getByRole('menuitem', { name: /^Settle/ }).click()
      await superseded()
      await page.getByRole('menuitem', { name: 'Move back to active' }).waitFor()
      await page.getByRole('menuitem', { name: 'Group' }).click()
      await page.getByRole('menuitemradio', { name: 'Checkout rewrite' }).click()
      const retiredRow = main.getByRole('row').filter({ hasText: 'Superseded column menu session' })
      await retiredRow.getByText(/Checkout rewrite/).waitFor()
      await superseded()
      await page.getByRole('menuitem', { name: 'Archive', exact: true }).click()
      await superseded()
      await page.getByRole('menuitem', { name: 'Restore' }).click()
      await superseded()
      await page.getByRole('menuitem', { name: 'Archive', exact: true }).waitFor()
      await page.goto(url(theme, 'live', '/dev'), { timeout: 120_000 })
      const sidebar = page.getByRole('navigation', { name: 'Dev', exact: true })
      const section = sidebar.getByRole('button', { name: /^T3 Sessions/ })
      assert.equal(await section.getAttribute('aria-expanded'), 'false')
      assert.equal(await sidebar.getByText('Review checkout', { exact: true }).count(), 0)
      await section.click()
      await sidebar.getByText('Review checkout', { exact: true }).waitFor()
      const foldedShelf = sidebar.getByRole('button', { name: /^Snoozed/ })
      assert.equal(await foldedShelf.getAttribute('aria-expanded'), 'false')
      await foldedShelf.click()
      await sidebar.getByText('Retry webhook', { exact: true }).waitFor()
      assert.equal(await foldedShelf.getAttribute('aria-expanded'), 'true')
      const group = sidebar.getByRole('button', { name: /^Checkout rewrite/ })
      await sidebar.getByText('Update cart', { exact: true }).waitFor()
      await group.click()
      await sidebar.getByText('Update cart', { exact: true }).waitFor({ state: 'hidden' })
      await sidebar.getByText('Review checkout', { exact: true }).waitFor()
      await page.reload({ timeout: 120_000 })
      await sidebar.getByText('Review checkout', { exact: true }).waitFor()
      assert.equal(await group.getAttribute('aria-expanded'), 'false')
      assert.equal(await sidebar.getByText('Update cart', { exact: true }).count(), 0)
      await picture('menu-folded')
      await foldedShelf.click()
      // The iPhone draws the same list from what the page publishes, sessions included.
      const published = await sidebar.evaluate(async navigation => {
        const { readMenuColumn } = await import('/src/components/shared/interface/menu-column.ts')
        const root = navigation.closest('[data-sidebar-menu]') ?? navigation.querySelector('[data-sidebar-menu]')
        return readMenuColumn(root, navigation, 'dev', 'Dev')?.model.entries
          .map(({ kind, title, hint, icon }) => ({ kind, title, hint, icon })) ?? null
      })
      assert.ok(published, 'the Dev menu is published to the phone app')
      const pages = published.slice(0, published.findIndex(entry => entry.kind === 'header'))
      assert.ok(pages.length > 3 && pages.every(entry => entry.kind === 'row' && entry.icon), 'Dev pages are single rows')
      assert.ok(published.some(entry => entry.kind === 'header' && entry.title === 'T3 Sessions'))
      assert.match(published.find(entry => entry.title === 'Review checkout')?.hint ?? '', /Studio Mac/)
    } finally { await session.close() }
  }
  const queued = await browser.newPage({ locale: 'en-GB', viewport: { width: 1440, height: 900 } })
  try {
    await queued.goto(url('daylight', 'queue'), { timeout: 120_000 })
    const ready = queued.locator('main')
    const actions = title => ready.getByRole('button', { name: 'Actions for ' + title })
    for (let index = 1; index <= 5; index++) {
      await actions('Queued session ' + index).click()
      await queued.getByRole('menuitem', { name: 'Pin', exact: true }).click()
      await ready.getByText('Saving…', { exact: true }).last().waitFor()
    }
    await ready.getByText('Saving…', { exact: true }).last().waitFor()
    await ready.getByText('Saving…', { exact: true }).first().waitFor({ state: 'hidden', timeout: 15_000 })
    for (let index = 1; index <= 5; index++) {
      await actions('Queued session ' + index).click()
      await queued.getByRole('menuitem', { name: 'Unpin', exact: true }).waitFor()
      await queued.keyboard.press('Escape')
    }
  } finally { await queued.close() }
  const german = await browser.newContext({ hasTouch: true, locale: 'de-DE', viewport: { width: 390, height: 900 } })
  try {
    const page = await german.newPage()
    page.on('pageerror', error => console.error('German Dev browser fixture:', error.message))
    await page.goto(url('daylight', 'groups-disabled'), { timeout: 120_000 })
    await page.locator('main').getByRole('button', { name: 'Aktionen für Check webhook logs' }).click()
    const explanation = page.getByText('Fürs Erste erledigt. Die Sitzung erscheint unter „Abgeschlossen“.', { exact: true })
    assert.equal(await explanation.evaluate(element => {
      const style = getComputedStyle(element)
      return style.whiteSpace === 'normal' && element.scrollWidth <= element.clientWidth
        && element.getBoundingClientRect().right <= innerWidth
    }), true)
    await page.getByText(/Schalte sie in T3 Code unter Einstellungen → Labs ein/).waitFor()
  } finally { await german.close() }
  console.log('T3 group, snooze, wake, pending, archive, restore, error and ticket checks passed at 1440 and 390 px, in daylight and midnight.')
} finally {
  await browser?.close()
  await stopProcess(admin)
}

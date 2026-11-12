import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * iMessage on a Mac's Overview (docs/standards/imessage.md) over mock data, at
 * 1280 and 390 px: off, on in Clients mode, the sending-address remedy, a
 * missing permission, and Personal Assistant mode. It checks that the address
 * dropdown lists phone numbers first and defaults to one, that each control
 * saves what it changed, and that Clients mode offers the Clients doorway.
 * Local and headless only; never in CI.
 */
const output = resolve(REPO_ROOT, process.env.IMESSAGE_SCREENSHOTS ?? 'e2e/screenshots/imessage')
const ADDRESSES = [
  { address: '+447700900500', kind: 'phone' }, { address: '+447700900501', kind: 'phone' },
  { address: 'owner@example.com', kind: 'email' },
]
const base = {
  available: true, unavailableReason: null, enabled: true, inForce: true, enabledAt: '2026-10-06T09:00:00.000Z',
  state: 'ready', stateAt: '2026-10-06T11:50:00.000Z', lastDeliveredAt: '2026-10-06T11:40:00.000Z', reachable: true,
  addresses: ADDRESSES, address: '+447700900500', mode: 'clients', sendsFrom: null,
  commsEndpointId: '33333333-0000-4000-8000-000000000001',
}
const STATES = {
  off: { ...base, enabled: false, inForce: false, enabledAt: null, state: null, stateAt: null, lastDeliveredAt: null,
    addresses: [], address: null, commsEndpointId: null },
  clients: base,
  'sends-from-other': { ...base, state: 'sends_from_other_address', sendsFrom: '+447700900501' },
  'needs-full-disk-access': { ...base, state: 'needs_full_disk_access' },
  assistant: { ...base, mode: 'assistant', commsEndpointId: null },
}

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
    let current = STATES.clients
    const saves = []
    await context.route('**/api/executors/*/imessage', async (route) => {
      if (route.request().method() === 'PUT') {
        const change = route.request().postDataJSON()
        saves.push(change)
        current = { ...current, ...change, ...(change.mode === 'assistant' ? { commsEndpointId: null } : {}) }
      }
      await route.fulfill({ json: { data: current } })
    })
    // Vite compiles the fixture on first load; on a busy machine that alone can take minutes.
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?page=computer&tab=overview&imessage=1`,
      { timeout: 600_000, waitUntil: 'domcontentloaded' })
    await page.locator('[data-imessage-switch]').waitFor({ timeout: 600_000 })
    for (const [name, state] of Object.entries(STATES)) {
      current = state
      await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?page=computer&tab=overview&imessage=1`, { timeout: 90_000 })
      // The section title is an uppercase label, not in innerText: wait for the switch row.
      await page.locator('[data-imessage-switch]').waitFor({ timeout: 60_000 })
      await page.waitForTimeout(250)
      await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `imessage-${name}-${width}.png`) })
    }
    // Clients mode: phone numbers first, the first one chosen, and the Clients doorway.
    current = STATES.clients
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?page=computer&tab=overview&imessage=1`, { timeout: 90_000 })
    const address = page.locator('[data-imessage-address]')
    await address.waitFor({ timeout: 60_000 })
    assert.equal(await address.inputValue(), '+447700900500', 'the first phone number is chosen')
    assert.deepEqual(await address.locator('option').allInnerTexts(),
      ['Phone +447700900500', 'Phone +447700900501', 'Email owner@example.com'])
    assert.equal(await page.locator('[data-imessage-open-clients]').count(), 1, 'Clients mode opens Clients')
    // Each control saves what it changed, and nothing else.
    await page.locator('[data-imessage-mode]').selectOption('assistant')
    await page.locator('[data-imessage-open-clients]').waitFor({ state: 'detached', timeout: 30_000 })
    await address.selectOption('owner@example.com')
    await page.waitForTimeout(500)
    assert.deepEqual(saves, [{ mode: 'assistant' }, { address: 'owner@example.com' }])
    // The remedy names both addresses.
    current = STATES['sends-from-other']
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?page=computer&tab=overview&imessage=1`, { timeout: 90_000 })
    await page.getByText('starts new conversations from +447700900501', { exact: false }).waitFor({ timeout: 60_000 })
    // Off on a Mac that is the owner's alone: the switch and nothing else, no pause notice.
    current = STATES.off
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?page=computer&tab=overview&imessage=1`, { timeout: 90_000 })
    await page.locator('[data-imessage-switch]').waitFor({ timeout: 60_000 })
    assert.equal(await page.getByText('Paused', { exact: false }).count(), 0, 'an off switch is not a paused one')
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`iMessage pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

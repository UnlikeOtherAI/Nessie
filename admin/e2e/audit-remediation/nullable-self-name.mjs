import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installTransport } from '../platform-skills/transport.mjs'

const output = resolve(homedir(), '.nessie/testing/admin-audit-20261014/nullable-self-name')
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  const widths = process.env.NULLABLE_NAME_VIEWPORTS?.split(',').map(Number) ?? [1280, 390]
  const names = process.env.NULLABLE_NAME_CASES === 'absent' ? [null] : [null, 'Čaj 🍵']
  for (const width of widths) for (const name of names) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', reducedMotion: 'reduce' })
    try {
      const { state, id } = await installTransport(context)
      state.selfDisplayName = name; state.selfProviderType = 'uoa'
      state.staleSelfAvatar = process.env.NULLABLE_NAME_STALE_AVATAR === '1'
      const staleAvatarReads = []
      context.on('request', (request) => {
        if (request.url().includes('stale-self-avatar.example')
          || request.url().includes(`/api/attachments/${id(999)}`)) staleAvatarReads.push(request.url())
      })
      await context.route('https://stale-self-avatar.example/**', (route) => route.fulfill({ status: 204 }))
      const page = await context.newPage(), errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${ADMIN_URL}/admin/personal/profile`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const label = name ?? 'Unknown user'
      await page.locator('.settings-row-title').getByText(label, { exact: true }).waitFor()
      await waitForStackSettled(page)
      assert.equal(await page.locator('input[type=email]').count(), 0, 'No local identity editing appears')
      assert.equal(state.selfDisplayName, name, 'Presentation does not mutate the canonical DTO')
      const prefix = `${width}-${name === null ? 'absent' : 'known'}${state.staleSelfAvatar ? '-stale-avatar' : ''}`
      await page.screenshot({ path: resolve(output, `${prefix}-profile.png`), animations: 'disabled' })
      if (width === 390) {
        await page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
        await waitForStackSettled(page)
      }
      await page.getByRole('button', { name: 'Account menu', exact: true }).filter({ visible: true }).click()
      await page.getByText(label, { exact: true }).filter({ visible: true }).last().waitFor()
      await page.getByRole('button', { name: 'Add another account', exact: true }).waitFor()
      await page.waitForFunction(() => document.getAnimations().every((animation) =>
        animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
      await page.screenshot({ path: resolve(output, `${prefix}-account.png`), animations: 'disabled' })
      await page.getByRole('link', { name: 'Your settings', exact: true }).click()
      if (width === 390) await page.getByRole('link', { name: 'Profile', exact: true }).click()
      await page.locator('.settings-row-title').getByText(label, { exact: true }).waitFor()
      assert.deepEqual(staleAvatarReads, [], 'Current UOA self never requests mirrored directory avatar bytes')
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  console.log(`Nullable canonical self-name profile/account checks passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }

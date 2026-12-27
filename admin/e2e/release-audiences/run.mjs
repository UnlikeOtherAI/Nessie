import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, SCREENSHOT_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.RELEASE_NOTES_EVIDENCE || SCREENSHOT_ROOT, 'release-audiences')
await mkdir(output, { recursive: true })
const browser = await launchBrowser()
let admin
try {
  admin = await startAdmin({ reuseExisting: false, env: { NESSIE_RELEASE_AUDIENCES_FIXTURE: '1' } })
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } })
    page.on('pageerror', (error) => console.error(error.message))
    page.on('response', response => {
      if (response.status() >= 400) console.error(response.status(), new URL(response.url()).pathname)
    })
    page.on('console', message => { if (message.type() === 'error') console.error(message.text().slice(0, 300)) })
    page.setDefaultTimeout(45_000)
    const url = ADMIN_URL + '/e2e/release-audiences/index.html'
    if (process.argv.includes('--before')) await page.route('**/.nessie-native-admin/release-history.json', (route) => route.fulfill({
      json: { schema: 1, releases: [{ schema: 1, version: 'a'.repeat(64), releaseVersion: '2.4.0' }] },
    }))
    await page.goto(url)
    const tab = page.getByRole('tab', { name: 'Internal notes' })
    await page.getByText('2.4.0').waitFor()
    assert.equal(await tab.count(), 0)
    await page.screenshot({ animations: 'disabled', path: resolve(output, width + '-member.png') })
    if (process.argv.includes('--before')) {
      await page.close()
      continue
    }
    const publicNote = page.getByRole('heading', { name: 'Find board labels', exact: true })
    const version = page.getByText('2.4.0', { exact: true })
    const retry = page.getByRole('button', { name: 'Try again', exact: true })
    await version.click()
    await publicNote.waitFor()
    await version.click()
    await publicNote.waitFor({ state: 'detached' })
    await page.goto(url + '?retry')
    await retry.click()
    await version.click()
    await retry.click()
    await publicNote.waitFor()
    assert.equal(await tab.count(), 0)
    assert.equal(await page.getByText('Database maintenance').count(), 0)
    await page.goto(url + '?operator')
    await tab.click()
    const privateNote = page.getByText('Database maintenance')
    await privateNote.waitFor()
    await page.getByRole('button', { name: 'Load more' }).click()
    await page.getByRole('heading', { name: 'Development setup' }).waitFor()
    await page.getByText(/Only super-admins with the UnlikeOtherAI team selected/).waitFor()
    assert.equal(await privateNote.count(), 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await page.screenshot({ animations: 'disabled', path: resolve(output, width + '-operator.png') })
    await page.evaluate(() => window.revokeNotes())
    await tab.waitFor({ state: 'detached' })
    assert.equal(await privateNote.count(), 0)
    await page.getByText('2.4.0').waitFor()
    await version.click()
    await publicNote.waitFor()
    assert.equal(await privateNote.count(), 0)
    await page.close()
  }
  console.log('News audience checks passed at phone and desktop widths.')
} finally {
  if (admin) await stopProcess(admin)
  await browser.close()
}

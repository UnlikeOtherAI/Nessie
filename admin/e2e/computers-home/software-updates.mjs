import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.COMPUTER_SOFTWARE_SCREENSHOT_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/computer-software'))
const id = '11111111-0000-4000-8000-000000000001'
const beforeVersion = '1.0.2'
const nextVersion = '1.0.3'
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(90_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    let state = { installedVersion: beforeVersion, phase: 'available', automatic: false }
    let requested = false
    let acceptedId
    let readFails = false
    let failNextRequest = false
    const requests = []
    await context.route('**/api/executors/' + id, route => route.fulfill(readFails ? { status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } } : { json: { data: {
      id, label: 'Studio Mac', profiles: [], status: 'online', authorizationRevision: 1,
      scope: { kind: 'private', organizationId: '22222222-0000-4000-8000-000000000001' },
      createdAt: '2026-10-06T12:00:00.000Z', updatedAt: new Date().toISOString(),
      software: { format: 1, sourceCommit: 'a'.repeat(40), channel: 'stable', canInstall: true,
        availableVersion: nextVersion, lastCheckedAt: '2026-11-08T00:00:00.000Z',
        ...(acceptedId ? { requestId: acceptedId } : {}), ...state },
      softwareUpdateRequested: requested,
    } } }))
    await context.route('**/api/executors/' + id + '/software-update', async route => {
      const body = route.request().postDataJSON()
      assert.deepEqual(Object.keys(body), ['requestId'], 'no release URL, version, policy or command can be chosen')
      assert.match(body.requestId, /^[a-f0-9-]{36}$/)
      requests.push(body.requestId)
      if (failNextRequest) { failNextRequest = false; await route.abort('connectionreset'); return }
      requested = true
      await route.fulfill({ json: { data: { requestId: body.requestId, requestedAt: new Date().toISOString() } } })
    })
    const open = async (extra = '') => {
      await page.goto(ADMIN_URL + '/e2e/computers-home/index.html?page=computer&tab=overview&software=available' + extra)
      try {
        await page.getByTestId('computer-software').getByText('Nessie Computer ' + beforeVersion, { exact: true }).waitFor()
      } catch (error) {
        await page.screenshot({ path: resolve(output, 'load-failed-' + width + '.png'), fullPage: true })
        throw new Error('Software panel did not load: ' + await page.locator('body').innerText() + '\n' + errors.join('\n'), { cause: error })
      }
    }
    const panel = page.getByTestId('computer-software')
    const picture = name => page.screenshot({ animations: 'disabled', path: resolve(output, name + '-' + width + '.png') })
    await open()
    await panel.getByText('Automatic updates are off.', { exact: false }).waitFor()
    await panel.getByText('Change this in Settings in Nessie Computer on Studio Mac.', { exact: false }).waitFor()
    await picture('available')
    await panel.getByRole('button', { name: 'Update to ' + nextVersion, exact: true }).click()
    await panel.getByText('Update requested. Waiting for this computer.', { exact: true }).waitFor()
    await picture('requested')
    assert.equal(requests.length, 1)
    acceptedId = requests[0]
    requested = false
    state = { ...state, phase: 'downloading', targetVersion: nextVersion }
    await panel.getByText('Downloading version ' + nextVersion + '…', { exact: true }).waitFor({ timeout: 20_000 })
    assert.equal(await panel.getByRole('button').count(), 0, 'progress replaces the update action')
    await picture('downloading')
    state = { ...state, phase: 'installing' }
    await panel.getByText('Installing version ' + nextVersion + '…', { exact: true }).waitFor({ timeout: 20_000 })
    state = { ...state, phase: 'restarting' }
    await panel.getByText('Restarting and reconnecting…', { exact: true }).waitFor({ timeout: 20_000 })
    state = { ...state, phase: 'idle', installedVersion: nextVersion, availableVersion: undefined }
    await panel.getByText('Updated to version ' + nextVersion + '.', { exact: true }).waitFor({ timeout: 20_000 })
    await picture('updated')

    state = { installedVersion: beforeVersion, phase: 'failed', automatic: true, targetVersion: nextVersion }
    acceptedId = randomUUID()
    await open()
    await panel.getByText('The update could not finish. You can try again.', { exact: true }).waitFor()
    await picture('failed')
    failNextRequest = true
    await panel.getByRole('button', { name: 'Try update again', exact: true }).click()
    await panel.getByText('The update request could not be sent. Try again.', { exact: true }).waitFor()
    const lost = requests.at(-1)
    await panel.getByRole('button', { name: 'Try update again', exact: true }).click()
    await panel.getByText('Update requested. Waiting for this computer.', { exact: true }).waitFor()
    assert.equal(requests.at(-1), lost, 'a lost reply retries the original request id')
    acceptedId = lost
    requested = false
    await panel.getByText('The update could not finish. You can try again.', { exact: true }).waitFor({ timeout: 20_000 })
    await panel.getByRole('button', { name: 'Try update again', exact: true }).click()
    await panel.getByText('Update requested. Waiting for this computer.', { exact: true }).waitFor()
    assert.notEqual(requests.at(-1), lost, 'an acknowledged recoverable failure starts a fresh request')

    state = { installedVersion: beforeVersion, phase: 'available', automatic: false }
    requested = false
    acceptedId = undefined
    await open('&access=team')
    assert.equal(await panel.getByRole('button').count(), 0, 'use-only readers cannot request an update')
    readFails = true
    await page.reload()
    await panel.getByText('The software status could not be read.', { exact: true }).waitFor()
    await picture('read-failed')
    readFails = false
    await panel.getByRole('button', { name: 'Try again', exact: true }).click()
    await panel.getByText('Nessie Computer ' + beforeVersion, { exact: true }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Computer software update journeys passed: ' + output)
} finally { await browser.close(); await stopProcess(admin) }

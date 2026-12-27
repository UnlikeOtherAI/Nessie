import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT, adminMode } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The wired Add a computer dialog against controlled API answers: refused and
 * rate-limited codes, a claim that adds the computer as the reader's own in the
 * current team with no fingerprint to compare, the wait until it is heard from,
 * the slow and cancelled waits, what it shares, sharing it, and Nessie
 * Desktop's own "Connect this computer" — at desktop and phone width.
 */
const organizationId = '22222222-2222-4222-8222-222222222222'
const executorId = '33333333-3333-4333-8333-333333333333'
const retainedExecutorId = '99999999-9999-4999-8999-999999999999'
const pairingId = '44444444-4444-4444-8444-444444444444'
const teamId = '55555555-5555-4555-8555-555555555555'
const viewerId = '66666666-6666-4666-8666-666666666666'
const marekId = '77777777-7777-4777-8777-777777777777'
const fingerprint = `sha256:${'a'.repeat(64)}`
const stamp = '2026-10-06T10:00:00.000Z'
const output = resolve(REPO_ROOT, 'e2e/screenshots/executor-pairing')
const unexpectedRequests = []

const installApi = async (context, world) => context.route('**/api/**', async (route) => {
  const request = route.request()
  const url = new URL(request.url())
  const path = url.pathname
  const body = request.method() === 'GET' ? null : request.postDataJSON()
  const respond = (data) => route.fulfill({ json: { data } })
  const refused = () => route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Refused' } } })
  const connectedId = world.reused ? retainedExecutorId : executorId
  if (path === `/api/executor-pairing/${pairingId}/outcome`) return respond(world.reused
    ? { status: 'reused', retainedExecutorId }
    : { status: world.status === 'revoked' ? 'cancelled' : 'waiting' })
  if (path === '/api/executor-pairing/options') return respond({
    organization: { id: organizationId, name: 'UnlikeOtherAI' }, scopes: ['private'],
    teams: [{ id: 'uoa-product', name: 'Product', projectIds: [] }],
  })
  if (path === '/api/executor-pairing/preview') {
    if (body.code === '88888888') {
      return route.fulfill({ status: 429, json: { error: { code: 'EXECUTOR_PAIRING_RATE_LIMITED', message: 'Wait' } } })
    }
    if (body.code !== '01234567') return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'No' } } })
    return respond({
      expiresAt: new Date(Date.now() + 600_000).toISOString(), fingerprint, machineName: 'MINIS', pairingId,
      platformFacts: { platform: { architecture: 'x64', os: 'windows', osMajorVersion: 19045 },
        sandboxBackend: 'hyperv', supervisor: 'service' },
    })
  }
  if (path === '/api/executor-pairing/claim') {
    world.claims.push(body)
    return respond({ executorId, pairingId, status: 'confirmed' })
  }
  if (path === `/api/v1/executors/${executorId}`) return respond({
    authorizationRevision: 1, createdAt: stamp, id: executorId, label: 'MINIS', profiles: ['workspace_sandbox'],
    scope: { kind: 'private', organizationId }, status: world.status, updatedAt: stamp,
  })
  if (world.reused && path === `/api/v1/executors/${retainedExecutorId}`) return respond({
    authorizationRevision: 7, createdAt: stamp, id: retainedExecutorId, label: 'MINIS', profiles: ['workspace_sandbox'],
    scope: { kind: 'private', organizationId }, status: 'online', updatedAt: stamp,
  })
  if (path === `/api/v1/executors/${connectedId}/access`) return respond({
    canManage: true, executorId: connectedId,
    effectiveAccess: { organizationRole: 'member', privateAssignment: 'admin', projectRole: null },
    descriptorRevisions: [{
      commandAllowlist: ['git *', 'pnpm *'], localPolicyDigest: fingerprint, operationKeys: ['file.read', 'command.run'],
      profiles: ['workspace_sandbox'], reviewStatus: 'active', revision: 1, workspaceFolders: ['nessie', 'shared'],
    }],
  })
  if ([executorId, connectedId].some(id => path === `/api/v1/executors/${id}/sharing`)) {
    if (request.method() === 'PUT') {
      assert.equal(path, `/api/v1/executors/${connectedId}/sharing`, 'sharing follows the resolved connection')
      world.shares.push(body)
      if (body.change.kind === 'team') world.everyone = body.change.enabled
      if (body.change.kind === 'person') {
        const fault = world.personFault
        world.personFault = null
        if (fault === 'refused') return refused()
        world.role = body.change.role
        if (fault === 'lost') return route.fulfill({
          status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Reply lost' } },
        })
      }
      return respond({ success: true })
    }
    const resolved = path === `/api/v1/executors/${connectedId}/sharing`
    if (resolved && world.sharingDenied) return refused()
    return respond({
      executorId: path.includes(retainedExecutorId) ? retainedExecutorId : executorId,
      teamId, ownerUserId: viewerId, everyone: resolved && Boolean(world.everyone), projects: [],
      people: resolved && world.role ? [{ userId: marekId, name: 'Marek Novák', role: world.role }] : [],
      availablePeople: [{ userId: viewerId, name: 'Ondrej Rafaj' }, { userId: marekId, name: 'Marek Novák' }],
      availableProjects: [],
    })
  }
  if (path === '/api/v1/identity/users' && world.directoryDenied) return refused()
  if (path === '/api/v1/identity/users') return respond([viewerId, marekId].map((id, index) => ({
    channelIds: [], createdAt: stamp, displayName: index ? 'Marek Novák' : 'Ondrej Rafaj',
    email: index ? 'marek@example.com' : 'ondrej@example.com', id, role: 'member', updatedAt: stamp,
  })))
  unexpectedRequests.push(`${request.method()} ${path}`)
  return route.fulfill({ status: 500, json: { error: { code: 'UNEXPECTED_FIXTURE_REQUEST' } } })
})

const enterCode = async (page, dialog, code) => {
  // A clicked box keeps its character, so a second code goes in after Backspace clears the boxes.
  await dialog.getByRole('textbox').last().click()
  for (let index = 0; index < 9; index += 1) await page.keyboard.press('Backspace')
  await page.keyboard.type(code)
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
}

const connectCode = async (page, dialog, code) => {
  await enterCode(page, dialog, code)
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
}

const openToCode = async (page) => {
  await page.getByRole('button', { name: 'Add a computer', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Yes, it is installed', exact: true }).click()
  await dialog.getByRole('button', { name: 'I have the code', exact: true }).click()
  return dialog
}

const retryAccess = async (dialog, allow) => {
  await dialog.getByText('Access could not be loaded.').waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Only me for now', exact: true }).count(), 0)
  assert.equal(await dialog.getByRole('button', { name: 'Save and choose agents', exact: true }).count(), 0)
  assert.equal(await dialog.getByRole('switch').count(), 0)
  allow()
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
}

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  if (adminMode() !== 'preview') {
    const served = await fetch(ADMIN_URL).then((response) => response.text())
    assert.ok(served.includes('@vite/client'), 'Pairing flow must run this worktree’s live Vite source')
  }
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const fixture = `${ADMIN_URL}/e2e/executor-pairing/index.html`
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 900 } })
    const world = { claims: [], shares: [], status: 'offline' }
    await installApi(context, world)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(fixture, { timeout: 90_000 })

    // Refusals say what to do, and nothing is claimed.
    let dialog = await openToCode(page)
    await enterCode(page, dialog, '88888888')
    await dialog.getByText('Too many tries in a row.', { exact: false }).waitFor()
    await enterCode(page, dialog, '87654321')
    await dialog.getByText('That code did not work.', { exact: false }).waitFor()
    await page.screenshot({ path: resolve(output, `refused-${width}.png`) })
    assert.equal(world.claims.length, 0)

    // The code is the whole proof: claimed for the current team, personal, under the machine's own name.
    await connectCode(page, dialog, '01234567')
    await dialog.getByText('Testing the connection to MINIS', { exact: false }).waitFor()
    assert.deepEqual(world.claims[0], {
      code: '01234567', fingerprint, label: 'MINIS', scope: { kind: 'private', organizationId }, teamId: 'uoa-product',
    })
    assert.doesNotMatch(await dialog.innerText(), /sha256|fingerprint/i, 'nobody is asked to compare a fingerprint')
    await page.screenshot({ path: resolve(output, `testing-${width}.png`) })
    world.status = 'online'
    await dialog.getByText('Computer connected', { exact: true }).waitFor({ timeout: 12_000 })
    await dialog.getByText('nessie  ·  shared', { exact: true }).waitFor()
    await dialog.getByText('git *  ·  pnpm *', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `connected-${width}.png`) })

    // Sharing writes the whole-team switch and each named person, then opens the computer.
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
    await dialog.getByRole('switch', { name: 'Everyone in Product can use it' }).click()
    const people = dialog.getByRole('textbox', { name: 'Or name people' })
    await people.fill('Ondrej')
    assert.equal(await dialog.getByRole('button', { name: /Ondrej Rafaj/ }).count(), 0, 'the reader is not offered to themselves')
    await people.fill('Marek')
    await dialog.getByRole('button', { name: /Marek Novák/ }).click()
    await page.screenshot({ path: resolve(output, `share-${width}.png`) })
    await dialog.getByRole('button', { name: 'Save and choose agents', exact: true }).click()
    await page.getByText(`Opened ${executorId} on agents`, { exact: true }).waitFor()
    assert.deepEqual(world.shares, [
      { teamId, change: { kind: 'team', enabled: true } },
      { teamId, change: { kind: 'person', role: 'use', userId: marekId } },
    ])

    // A fresh opening starts empty.
    dialog = await openToCode(page)
    assert.equal(await dialog.getByRole('textbox').first().inputValue(), '')
    await dialog.getByRole('textbox').first().focus()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    // A computer that does not answer: what to check, after about a minute; one that cancels: a new code.
    await page.clock.install()
    await page.goto(fixture, { timeout: 90_000 })
    world.status = 'offline'
    dialog = await openToCode(page)
    await connectCode(page, dialog, '01234567')
    await dialog.getByText('Testing the connection to MINIS', { exact: false }).waitFor()
    await page.clock.fastForward('01:05')
    await dialog.getByText('MINIS has not answered yet', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `slow-${width}.png`) })
    await dialog.getByRole('button', { name: 'Keep waiting', exact: true }).click()
    await dialog.getByText('Testing the connection to MINIS', { exact: false }).waitFor()
    world.status = 'revoked'
    await page.clock.fastForward('00:04')
    await dialog.getByText('MINIS stopped the connection', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Get a new code', exact: true }).click()
    await dialog.getByRole('heading', { name: 'Get a code from Nessie Computer' }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()

    // Reusing the same team follows the retained connection; it is never a cancelled setup.
    const reused = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 900 } })
    const duplicate = { claims: [], shares: [], status: 'revoked', reused: true, role: 'admin', sharingDenied: true }
    await installApi(reused, duplicate)
    const duplicatePage = await reused.newPage()
    const reuseErrors = []
    duplicatePage.on('pageerror', error => reuseErrors.push(String(error)))
    await duplicatePage.goto(fixture, { timeout: 90_000 })
    const duplicateDialog = await openToCode(duplicatePage)
    await connectCode(duplicatePage, duplicateDialog, '01234567')
    await duplicateDialog.getByText('Computer connected', { exact: true }).waitFor({ timeout: 12_000 })
    assert.equal(await duplicateDialog.getByText('MINIS stopped the connection', { exact: true }).count(), 0)
    assert.equal(await duplicateDialog.getByRole('button', { name: 'Get a new code', exact: true }).count(), 0)
    await duplicatePage.screenshot({ path: resolve(output, `reused-${width}.png`) })
    await duplicateDialog.getByRole('button', { name: 'Continue', exact: true }).click()
    await retryAccess(duplicateDialog, () => { duplicate.sharingDenied = false })
    await duplicateDialog.getByRole('textbox', { name: 'Or name people' }).fill('Marek')
    assert.equal(await duplicateDialog.getByRole('button', { name: /Marek Novák/ }).count(), 0)
    assert.equal(await duplicateDialog.getByRole('button', { name: 'Only me for now' }).count(), 0)
    await duplicateDialog.getByRole('button', { name: 'Save and choose agents', exact: true }).click()
    await duplicatePage.getByText(`Opened ${retainedExecutorId} on agents`, { exact: true }).waitFor()
    assert.equal(duplicate.claims.length, 1)
    assert.deepEqual(duplicate.shares, [], 'reuse never changes existing grants')
    assert.deepEqual(reuseErrors, [])
    await reused.close()

    // The team grant lands first. Retry the person only if the grant
    // actually failed, including when the response alone was lost.
    for (const personFault of ['refused', 'lost']) {
      const retry = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 900 } })
      const pending = { claims: [], shares: [], status: 'online', directoryDenied: true, personFault }
      await installApi(retry, pending)
      const retryPage = await retry.newPage()
      const errors = []
      retryPage.on('pageerror', error => errors.push(String(error)))
      await retryPage.goto(fixture, { timeout: 90_000 })
      const share = await openToCode(retryPage)
      await connectCode(retryPage, share, '01234567')
      await share.getByText('Computer connected', { exact: true }).waitFor()
      await share.getByRole('button', { name: 'Continue', exact: true }).click()
      await retryAccess(share, () => { pending.directoryDenied = false })
      await share.getByRole('button', { name: 'Only me for now', exact: true }).waitFor()
      const team = share.getByRole('switch', { name: 'Everyone in Product can use it', exact: true })
      await team.click()
      await share.getByRole('textbox', { name: 'Or name people' }).fill('Marek')
      await share.getByRole('button', { name: /Marek Novák/ }).click()
      const save = share.getByRole('button', { name: 'Save and choose agents', exact: true })
      await save.click()
      await share.getByText('Sharing could not be saved.', { exact: false }).waitFor()
      assert.equal(await team.isChecked(), true)
      assert.equal(await team.isDisabled(), true)
      assert.equal(await share.getByRole('button', { name: 'Only me for now' }).count(), 0)
      await save.click()
      await retryPage.getByText(`Opened ${executorId} on agents`, { exact: true }).waitFor()
      const person = { teamId, change: { kind: 'person', role: 'use', userId: marekId } }
      assert.deepEqual(pending.shares, [
        { teamId, change: { kind: 'team', enabled: true } }, person, ...(personFault === 'refused' ? [person] : []),
      ])
      assert.equal(pending.claims.length, 1)
      assert.equal(pending.role, 'use')
      assert.deepEqual(errors, [])
      await retry.close()
    }

    // Nessie Desktop on Windows and Linux connects the computer it runs on: no download, no typing.
    for (const platform of ['windows', 'linux']) {
      const desktop = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 900 } })
      const native = { claims: [], shares: [], status: 'offline' }
      await installApi(desktop, native)
      await desktop.exposeFunction('confirmedNatively', () => { native.status = 'online' })
      await desktop.addInitScript((os) => {
        window.__nessieDesktopPlatform = os
        window.__companionCalls = []
        window.__TAURI_INTERNALS__ = { invoke: async (command) => {
          window.__companionCalls.push(command)
          if (command === 'executor_companion_status') return { availability: 'available', platform: os, executors: [], reason: '' }
          if (command === 'executor_companion_pairing_start') return '01234567'
          if (command === 'executor_companion_pairing_confirm') await window.confirmedNatively()
          return undefined
        } }
      }, platform)
      const desktopPage = await desktop.newPage()
      const desktopErrors = []
      desktopPage.on('pageerror', (error) => desktopErrors.push(String(error)))
      await desktopPage.goto(fixture, { timeout: 90_000 })
      await desktopPage.getByRole('button', { name: 'Add a computer', exact: true }).click()
      const desktopDialog = desktopPage.getByRole('dialog')
      await desktopDialog.getByRole('button', { name: 'Connect this computer', exact: true }).click()
      await desktopDialog.getByText('Computer connected', { exact: true }).waitFor({ timeout: 12_000 })
      await desktopPage.screenshot({ path: resolve(output, `desktop-${platform}-${width}.png`) })
      const calls = await desktopPage.evaluate(() => window.__companionCalls)
      assert.equal(calls.filter((call) => call === 'executor_companion_pairing_start').length, 1)
      assert.equal(calls.filter((call) => call === 'executor_companion_pairing_confirm').length, 1)
      assert.ok(!calls.includes('executor_companion_stop'), 'an existing connection is never stopped')
      assert.equal(native.claims[0].label, 'MINIS')
      assert.deepEqual(desktopErrors, [])
      await desktop.close()
    }
  }
  assert.deepEqual(unexpectedRequests, [])
  console.log(`Add a computer flows passed; screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

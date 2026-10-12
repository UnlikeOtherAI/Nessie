import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const teamId = 'bbbbbbbb-0000-4000-8000-000000000001'
const otherTeamId = 'bbbbbbbb-0000-4000-8000-000000000002'
const userId = 'aaaaaaaa-0000-4000-8000-000000000001'
const output = resolve(REPO_ROOT, 'e2e/screenshots/computer-access')
const fixture = `${ADMIN_URL}/e2e/computers-home/index.html?state=some&sharing=1`
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const scenario of [
    { name: 'phone', width: 390 },
    { name: 'narrow-desktop', width: 1280, sidebar: true },
    { name: 'wide-desktop', width: 1600 },
  ]) {
    const context = await browser.newContext({ hasTouch: scenario.width === 390,
      locale: 'en-GB', viewport: { height: 900, width: scenario.width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const grants = new Map([['studio-mac', false], ['thinkpad', true], ['marek-pc', false]])
    const writes = []
    let failRead = false
    let failWrite = false
    let releaseWrite
    let heldWrite
    await page.route('**/api/executors/*/sharing*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const id = url.pathname.split('/')[3]
      if (!grants.has(id)) {
        await route.fulfill({ status: 403, json: { error: { code: 'EXECUTOR_ACCESS_DENIED', message: 'Denied' } } })
        return
      }
      if (request.method() === 'PUT') {
        const body = request.postDataJSON()
        writes.push({ id, ...body })
        if (heldWrite) await heldWrite
        if (failWrite) {
          await route.fulfill({ status: 500, json: { error: { code: 'SHARING_FAILED', message: 'Failed' } } })
          return
        }
        assert.equal(body.change.kind, 'team')
        grants.set(id, body.change.enabled)
        await route.fulfill({ json: { data: { updated: true } } })
        return
      }
      if (failRead && id === 'studio-mac') {
        await route.fulfill({ status: 500, json: { error: { code: 'SHARING_UNAVAILABLE', message: 'Failed' } } })
        return
      }
      await route.fulfill({ json: { data: {
        executorId: 'cccccccc-0000-4000-8000-000000000001', teamId: url.searchParams.get('teamId'),
        ownerUserId: userId, everyone: grants.get(id),
        people: [{ userId, name: 'Chosen colleague', role: 'use' }],
        projects: [{ projectId: 'dddddddd-0000-4000-8000-000000000001', name: 'Chosen project' }],
        availablePeople: [], availableProjects: [],
      } } })
    })
    const url = `${fixture}&help=${scenario.width === 390 ? '0' : '1'}` + (scenario.sidebar ? '&sidebar=wide' : '')
    await page.goto(url)
    const control = (name = 'Studio Mac') => page.getByRole('radiogroup', { name: `Who can use ${name}`, exact: true })
    const selected = (name, value) => control(name).getByRole('radio', { name: value, exact: true })
    await selected('Studio Mac', 'Private').waitFor()
    assert.equal(await selected('Studio Mac', 'Private').getAttribute('aria-checked'), 'true')
    assert.equal(await selected('Ondrej’s ThinkPad', 'Team').getAttribute('aria-checked'), 'true',
      'an owner sees actual whole-team sharing, not ownership as privacy')
    assert.equal(await control('Marek’s PC').count(), 1, 'a delegated administrator can change access')
    assert.equal(await control('Build server').count(), 0, 'use access does not grant a control')
    assert.equal(await page.getByText('Everyone in Product', { exact: true }).filter({ visible: true }).count(), 1)
    await selected('Studio Mac', 'Team').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="radiogroup"]')]
      .filter((node) => node.getAttribute('aria-label') === 'Who can use Studio Mac')
      .every((node) => node.querySelector('[role="radio"][aria-checked="true"]')?.textContent === 'Team'))
    assert.deepEqual(writes.at(-1), { id: 'studio-mac', teamId, change: { kind: 'team', enabled: true } })
    assert.equal(await page.evaluate(() => window.openedComputer), undefined, 'changing access never opens the row')
    await selected('Studio Mac', 'Private').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="radiogroup"]')]
      .filter((node) => node.getAttribute('aria-label') === 'Who can use Studio Mac')
      .every((node) => node.querySelector('[role="radio"][aria-checked="true"]')?.textContent === 'Private'))
    assert.equal(writes.at(-1).change.enabled, false)

    // A save remains pending across the narrow/wide responsive copies.
    heldWrite = new Promise((resolveWrite) => { releaseWrite = resolveWrite })
    failWrite = true
    await selected('Studio Mac', 'Team').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Who can use Studio Mac"] button')]
      .every((button) => button.disabled))
    await page.setViewportSize({ width: scenario.width === 390 ? 1600 : 390, height: 900 })
    if (scenario.width !== 390) await page.getByRole('button', { name: 'Hide help', exact: true }).click()
    assert.equal(await selected('Studio Mac', 'Team').isDisabled(), true)
    releaseWrite()
    heldWrite = undefined
    await page.getByRole('alert').getByText('Access could not be saved. Try again.', { exact: true }).waitFor()
    assert.equal(await selected('Studio Mac', 'Private').getAttribute('aria-checked'), 'true', 'refusal keeps saved privacy')
    failWrite = false
    await selected('Studio Mac', 'Private').press('ArrowRight')
    await page.waitForFunction(() => [...document.querySelectorAll('[role="radiogroup"]')]
      .filter((node) => node.getAttribute('aria-label') === 'Who can use Studio Mac')
      .every((node) => node.querySelector('[role="radio"][aria-checked="true"]')?.textContent === 'Team'))
    assert.equal(await page.getByRole('alert').count(), 0, 'retry clears the refusal in both responsive copies')
    await page.setViewportSize({ width: scenario.width, height: 900 })
    if (scenario.width !== 390) await page.getByRole('button', { name: 'Show help', exact: true }).click()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `${scenario.name}.png`) })
    const bounds = await control().boundingBox()
    assert.ok(bounds && bounds.width > 100 && bounds.x >= 0 && bounds.x + bounds.width <= scenario.width,
      'the complete segmented control fits the pane')
    assert.equal(await page.evaluate(() => window.openedComputer), undefined)

    // A failed read offers a real retry, and a team change reads its own state.
    failRead = true
    await page.reload()
    await page.getByText('Access could not be loaded.', { exact: true }).filter({ visible: true }).waitFor()
    failRead = false
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await selected('Studio Mac', 'Team').waitFor()
    grants.set('studio-mac', false)
    await page.goto(`${url}&team=other`)
    await selected('Studio Mac', 'Private').waitFor()
    await selected('Studio Mac', 'Team').click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="radiogroup"]')]
      .filter((node) => node.getAttribute('aria-label') === 'Who can use Studio Mac')
      .every((node) => node.querySelector('[role="radio"][aria-checked="true"]')?.textContent === 'Team'))
    assert.equal(writes.at(-1).teamId, otherTeamId, 'the change names only the selected team')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${scenario.name}: saved access, permissions, refusal, responsive pending state, keyboard and team scope`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}

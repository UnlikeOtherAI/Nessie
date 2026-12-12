import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY as key } from '@nessie/schemas'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { administrationFixture, ids } from '../organization-admin/fixtures.mjs'

const before = process.env.MODELS_POLICY_BEFORE === '1'
const output = process.env.MODELS_POLICY_EVIDENCE ?? join(homedir(), '.nessie/testing/models-policy')
const admin = await startAdmin({ reuseExisting: false, configFile: 'e2e/models-home/vite.config.ts' })
const browser = await launchBrowser()
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const fixture = administrationFixture('admin')
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'policy-admin' })
    const { page, errors } = await context.newPage()
    try {
      const replies = { organization: 503, team: 200 }
      const writes = []
      let gate
      const success = (route, data) => route.fulfill({ json: { data } })
      await page.route('**/api/v1/workflows/settings/scoped**', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.pathname.endsWith('/' + key) && request.method() === 'PUT') {
          writes.push(request.postDataJSON())
          return success(route, {})
        }
        if (url.searchParams.get('keys') !== key) return route.fallback()
        const scope = url.searchParams.get('scope')
        if (scope === 'team') assert.equal(url.searchParams.get('teamId'), ids.team)
        if (gate) await gate
        const status = replies[scope]
        if (status !== 200) return route.fulfill({ status, json: { error: { message: 'Policy read failed.' } } })
        return success(route, { settings: [{ key, value: true, canEdit: true,
          lockedAtScope: null, lockedHere: false, setAtScope: 'organization' }] })
      })
      await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
      await page.goto(ADMIN_URL + '/admin/models', { waitUntil: 'commit' })
      page.setDefaultTimeout(180_000)
      const settings = page.getByRole('list', { name: 'Settings', exact: true })
      const unavailable = settings.getByText(/We couldn’t check/)
      const checking = settings.getByText(/Checking who may set this/)
      const org = settings.getByRole('switch', { name: 'Stop people using AI on their own computers', exact: true })
      const team = page.getByTestId('models-team-own-computers')
      const lock = settings.getByRole('switch', { name: /Lock AI/ })
      if (before) {
        await lock.waitFor()
        assert.ok(await lock.isEnabled())
        assert.ok(await settings.getByRole('switch', { name: 'Let people use AI on their own computers' }).isDisabled())
      } else {
        await unavailable.waitFor()
        assert.equal(await settings.getByRole('switch').count(), 0)
      }
      await settings.scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(output, (before ? 'before-' : 'after-') + name + '.png'), animations: 'disabled' })
      if (before) continue

      replies.organization = 200
      replies.team = 503
      let release
      gate = new Promise((done) => { release = done })
      await settings.getByRole('button', { name: 'Retry' }).click()
      await checking.waitFor()
      assert.equal(await settings.getByRole('switch').count(), 0)
      release()
      gate = null
      await org.waitFor()
      await team.getByRole('switch').waitFor()
      assert.equal(writes.length, 0)

      // This save invalidates both successful reads. The team's cached value
      // must disappear even though React Query retains it after the failed GET.
      await org.click()
      await team.getByText(/We couldn’t check/).waitFor()
      assert.equal(await team.getByRole('switch').count(), 0)
      assert.ok(await lock.isEnabled())
      assert.deepEqual(writes, [{ locked: false, scope: 'organization', teamId: null, value: false }])
      replies.team = 403
      await team.getByRole('button', { name: 'Retry' }).click()
      await team.getByText(/Only an organisation administrator/).waitFor()
      assert.equal(await team.getByRole('switch').count(), 0)
      replies.team = 200
      await page.reload()
      await team.getByRole('switch').waitFor()
      // The team's save also refetches the organisation. A failure here
      // suppresses its previous On value, its lock and the dependent team row.
      replies.organization = 503
      await team.getByRole('switch').click()
      await unavailable.waitFor()
      assert.equal(await settings.getByRole('switch').count(), 0)
      assert.deepEqual(writes[1], { locked: false, scope: 'team', teamId: ids.team, value: false })
      replies.organization = 200
      await settings.getByRole('button', { name: 'Retry' }).click()
      await org.waitFor()
      await team.getByRole('switch').waitFor()
      assert.equal(writes.length, 2)
      assert.deepEqual(errors, [])
    } catch (error) {
      console.error(page.url(), errors, await page.locator('body').innerText({ timeout: 3000 }).catch(() => ''), fixture.reads.slice(-12))
      throw error
    } finally { await context.close() }
  }
  console.log('Models policy journeys passed. Evidence in ' + output)
} finally {
  await browser.close()
  await stopProcess(admin)
}

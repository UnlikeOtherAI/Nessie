import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { clickBackTo, clickChannelRow } from '../navigation/lib/page.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createTeamContentFixture, teams } from './fixtures.mjs'

const output = resolve(process.env.NESSIE_TEAM_CONTENT_EVIDENCE_DIR
  || resolve(homedir(), '.local/share/nessie/testing/team-content-20260930'))
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const fixture = createTeamContentFixture()
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: fixture.initialToken })
    const { page, errors } = await context.newPage()
    await page.addInitScript(() => {
      window.__draftWrites = []
      for (const method of ['setItem', 'removeItem']) {
        const original = Storage.prototype[method]
        Storage.prototype[method] = function (key, value) {
          if (key.startsWith('nessie.content.v1:') && key.includes('draft:composer:')) {
            window.__draftWrites.push({ method, key, value, path: location.pathname })
          }
          return original.call(this, key, value)
        }
      }
    })
    await page.routeWebSocket('**/api/activity*', (socket) => socket.onMessage(() => {}))
    const composer = () => page.locator(`${name === 'phone' ? '[data-phone-navigation-layer="current"] ' : ''}.mention-editor[role="textbox"]`)
    const saveDraft = async (team) => {
      await composer().fill(`Unsent private ${team.name} draft`)
      await page.waitForFunction(({ channelId, text }) => Object.keys(localStorage).some((key) =>
        key.startsWith('nessie.content.v1:') && key.endsWith(`draft:composer:${channelId}`)
          && localStorage.getItem(key).includes(text)), {
        channelId: team.channelId, text: `Unsent private ${team.name} draft`,
      })
    }
    const selectTeam = async (team) => {
      // The phone team's home control is on the Channels root, reached through its shared Back.
      if (name === 'phone') await clickBackTo(page, 'Back to Channels')
      await page.getByRole('button', { name: 'Switch team', exact: true }).click()
      await page.getByRole('button', { name: `Team ${team.name}, Shared organisation`, exact: true }).click()
      if (name === 'phone') await clickChannelRow(page, `Room ${team.name}`)
      await page.getByText(`Private ${team.name} message`, { exact: true }).waitFor()
      if (name === 'phone') await waitForStackSettled(page)
    }
    try {
      await page.goto(`${ADMIN_URL}/channels/${teams[0].channelId}`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Private A message', { exact: true }).waitFor()
      if (name === 'phone') await waitForStackSettled(page)
      await saveDraft(teams[0])
      await page.screenshot({ path: resolve(output, `${name}-team-A.png`) })
      const original = await page.evaluate(async () => {
        const { createApiClient } = await import('/src/lib/api-client.ts')
        const { readTeamContentContext } = await import('/src/lib/team-content-context.ts')
        window.__teamContentResult = 'waiting'
        void createApiClient(localStorage.getItem('nessie.admin.token')).get('/api/held-team-content').then(
          () => { window.__teamContentResult = 'accepted' },
          (error) => { window.__teamContentResult = error.name },
        )
        return readTeamContentContext().generation
      })
      await fixture.held
      await selectTeam(teams[1])
      assert.equal(await page.getByText('Private A message', { exact: true }).count(), 0)
      assert.equal(await page.getByText('Project A', { exact: true }).count(), 0)
      assert.equal(await composer().innerText(), '')
      await saveDraft(teams[1])
      await page.screenshot({ path: resolve(output, `${name}-team-B-held-A.png`) })
      // Returning to A must still reject the old A request, even with the same durable team key.
      await selectTeam(teams[0])
      await composer().filter({ hasText: 'Unsent private A draft' }).waitFor()
      assert.equal(await composer().innerText(), 'Unsent private A draft')
      const returned = await page.evaluate(async () => {
        const { readTeamContentContext } = await import('/src/lib/team-content-context.ts')
        return readTeamContentContext().generation
      })
      assert.notEqual(returned, original)
      fixture.release()
      await page.waitForFunction(() => window.__teamContentResult === 'AbortError')
      assert.equal(await page.getByText('Private B message', { exact: true }).count(), 0)
      assert.equal((await page.locator('body').innerText()).includes('RETIRED_A_RESPONSE'), false)
      assert.deepEqual(fixture.switches, ['B', 'A'])
      await page.screenshot({ path: resolve(output, `${name}-team-A-new-generation.png`) })
      for (const kind of ['sid', 'generation']) {
        fixture.holdAgain()
        const originalSession = await page.evaluate(async () => {
          const { createApiClient } = await import('/src/lib/api-client.ts')
          const { readTeamContentContext } = await import('/src/lib/team-content-context.ts')
          window.__teamContentResult = 'waiting'
          void createApiClient(localStorage.getItem('nessie.admin.token')).get('/api/held-team-content').then(
            () => { window.__teamContentResult = 'accepted' },
            (error) => { window.__teamContentResult = error.name },
          )
          return readTeamContentContext().generation
        })
        await fixture.held
        fixture.replaceSession(kind)
        // Exercise the real provider's returned-document restore and refresh coordinator.
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
        await page.waitForFunction((previous) => window.__nessieContentGeneration !== previous, originalSession)
        await page.getByText('Private A message', { exact: true }).waitFor()
        await composer().filter({ hasText: 'Unsent private A draft' }).waitFor()
        fixture.release()
        await page.waitForFunction(() => window.__teamContentResult === 'AbortError')
        assert.equal((await page.locator('body').innerText()).includes('RETIRED_A_RESPONSE'), false)
        await page.screenshot({ path: resolve(output, `${name}-same-team-${kind}-retired.png`) })
      }
      assert.deepEqual(errors, [])
      console.log(`team-content ${name}: actual A-B-A picker plus same-team SID/generation retirement, drafts and held HTTP passed`)
    } catch (error) {
      fixture.release()
      await page.screenshot({ path: resolve(output, `${name}-failure.png`) })
      console.error({ errors, switches: fixture.switches })
      console.error(await page.evaluate(() => ({
        drafts: Object.fromEntries(Object.keys(localStorage).filter((key) => key.includes('draft:composer:'))
          .map((key) => [key, localStorage.getItem(key)])), writes: window.__draftWrites,
      })))
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}

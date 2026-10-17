import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HubSpotSyncSettingsSchema } from '@nessie/schemas'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createCommsPage } from '../comms/page.mjs'

export const runHubSpotLabelProofs = async ({ browser, adminUrl, shots }) => {
  for (const width of [1280, 390]) {
    const base = createCommsFixtures()
    const settings = HubSpotSyncSettingsSchema.parse({ teams: [{
      id: base.ids.team, name: null, canConfigure: false, deepCrmAvailable: true,
      linkedToUoa: true, canReuseConnection: false, connection: null, run: null,
    }] })
    const fixture = { ...base, respond: async (route, request) => {
      const path = new URL(request.url()).pathname
      if (path === '/api/hubspot-sync') return route.fulfill({ json: { data: settings } })
      if (path === '/api/auth/me') return base.respond({ fulfill: response => {
        const body = JSON.parse(response.body)
        body.data.user.superAdmin = true
        return route.fulfill({ ...response, body: JSON.stringify(body) })
      } }, request)
      return base.respond(route, request)
    } }
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    try {
      await page.goto(`${adminUrl}/admin/personal/hubspot`)
      const team = page.getByRole('combobox', { name: 'Team', exact: true })
      await team.getByRole('option', { name: 'Team name unavailable', exact: true }).waitFor({ state: 'attached' })
      assert.equal(await team.inputValue(), base.ids.team,
        'an unavailable current label preserves the selected stable team')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      assert.deepEqual(errors, [])
      await page.screenshot({ path: join(shots, `hubspot-team-label-${width}.png`), fullPage: true })
      console.log(`HubSpot nullable current team label passed at ${width}px`)
    } catch (error) {
      await page.screenshot({ path: join(shots, `hubspot-team-label-failure-${width}.png`), fullPage: true })
      await writeFile(join(shots, `hubspot-team-label-failure-${width}.html`), await page.content())
      throw error
    } finally {
      await context.close()
    }
  }
}

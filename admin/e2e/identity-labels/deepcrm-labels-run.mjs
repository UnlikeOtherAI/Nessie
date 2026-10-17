import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openScenario, VIEWPORTS } from '../deepcrm-tools/helpers.mjs'

/** The existing Access tab and tool picker retain stable sections without a current UOA label. */
export const runDeepCrmLabelProofs = async ({ browser, shots }) => {
  for (const viewport of VIEWPORTS) {
    const { close, page } = await openScenario(browser, viewport,
      'scenario=access&viewer=owner&teams=1&unavailableTeamName=true')
    try {
      const rows = page.getByTestId('agent-access-deep-crm')
      await rows.first().waitFor()
      assert.equal(await rows.count(), 1, 'the exact selected team remains present without its current label')
      assert.match(await rows.nth(0).innerText(), /DeepCRM for Team name unavailable: 12 of 75 tools on/)
      assert.match(await rows.first().innerText(), /When you ask it, it acts in DeepCRM as you\./)
      assert.equal(await page.locator('#agent-tool-deep-crm-70000000-0000-4000-8000-000000000003').count(), 0,
        'no sibling team appears in the selected-team response')
      const section = page.locator('#agent-tool-deep-crm-70000000-0000-4000-8000-000000000002')
      const header = section.getByRole('button', { name: /^DeepCRM/ }).first()
      await header.click()
      await section.getByRole('button', { name: /^Records, / }).click()
      await section.getByText('crm_record_get', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await rows.first().scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(shots, `deepcrm-team-label-${viewport.width}.png`), fullPage: true })
      console.log(`DeepCRM nullable team labels and physical tool picker passed at ${viewport.width}px`)
    } catch (error) {
      await page.screenshot({ path: join(shots, `deepcrm-team-label-failure-${viewport.width}.png`), fullPage: true })
      await writeFile(join(shots, `deepcrm-team-label-failure-${viewport.width}.html`), await page.content())
      throw error
    } finally {
      await close(`DeepCRM nullable labels at ${viewport.width}`)
    }
  }
}

import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { projectId } from '../document-reader/fixtures.mjs'
import { createWireframeFixture, installWireframeFixture, documentId, spaceId } from './fixture.mjs'

/** The same file branch must be reachable outside the global Documents tree. */
export const verifyWireframeMenuScopes = async ({ browser, output, baseline }) => {
  const results = []
  for (const scope of ['project', 'readonly']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const state = createWireframeFixture()
    await installWireframeFixture(context, state, {
      projectDocuments: scope === 'project', readOnly: scope === 'readonly',
    })
    for (const listing of state.listings) listing.push(state.page)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000); page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    try {
      const base = scope === 'project'
        ? `/projects/${projectId}/docs/spaces/${spaceId}` : `/knowledge-base/spaces/${spaceId}`
      await page.goto(`${ADMIN_URL}${base}?view=tree`)
      await page.locator(`[data-finder-row="${documentId}"]:visible`).click()
      const frame = page.frameLocator('[data-testid="wireframe-preview"]')
      await frame.getByRole('heading', { name: 'Home', exact: true }).waitFor()
      if (scope === 'project') await page.screenshot({
        path: resolve(output, `${baseline ? 'before' : 'after'}-1440-project.png`), animations: 'disabled',
      })
      if (!baseline) {
        await page.locator('[data-wireframe-file="content/pages/about.yaml"]:visible').click()
        await frame.getByRole('heading', { name: 'About', exact: true }).waitFor()
        assert.equal(new URL(page.url()).pathname, `${base}/items/${documentId}`)
        await page.reload()
        await frame.getByRole('heading', { name: 'About', exact: true }).waitFor()
        assert.equal(await page.locator('[data-wireframe-folder]').count(), 0)
        assert.equal(await page.locator('[data-wireframe-file="content/components/footer.yaml"]').count(), 0)
        if (scope === 'readonly') {
          assert.equal(await page.getByRole('radio', { name: 'Lines', exact: true }).isDisabled(), true)
          assert.equal(await page.getByTestId('wireframe-chat-toggle').count(), 0)
          assert.equal(await page.getByTestId('wireframe-point').count(), 0)
          assert.deepEqual(state.posts, [])
        }
      }
      assert.deepEqual(errors, [])
      results.push({ scope, baseline, fileNavigation: !baseline, reload: !baseline, errors })
    } catch (error) {
      await page.screenshot({ path: resolve(output, `failure-${scope}.png`) }).catch(() => {})
      await writeFile(resolve(output, `failure-${scope}.json`), JSON.stringify({ error: String(error),
        url: page.url(), body: await page.locator('body').innerText().catch(() => ''), errors }, null, 2))
      throw error
    } finally { await context.close() }
  }
  return results
}

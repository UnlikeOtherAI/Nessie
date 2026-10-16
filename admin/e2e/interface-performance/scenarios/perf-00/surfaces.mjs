import assert from 'node:assert/strict'
import { channels, ids, installBaselineFixture, spaceId } from './baseline-fixture.mjs'

const go = async (page, baseURL, path) => page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' })
const channelReady = (page) => page.getByText('General saved message', { exact: true }).waitFor()
const prepare = ({ context }) => installBaselineFixture(context)
const scenario = (id, description, run, options = {}) => ({
  id: `perf-00-${id}`, ticket: 'PERF-00', description, fixtureMode: 'mock-http', prepare, run, ...options,
})

export const scenarios = [
  scenario('cold-launch', 'Fresh context, channel message and composer usable', async ({ page, baseURL }) => {
    await go(page, baseURL, `/channels/${channels[0].id}`)
    await channelReady(page)
    await page.locator('[contenteditable="true"]').filter({ visible: true }).first().waitFor()
  }),
  scenario('saved-read-reload', 'Reload after eligible board snapshot is saved', async ({ page }) => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('Saved delivery ticket', { exact: true }).waitFor()
  }, { prepare: async ({ context, page, baseURL }) => {
    // Reuse the existing cache fixture so its exact saved-read contract stays owned there.
    const { createReadCacheFixtures } = await import('../../../read-cache/fixtures.mjs')
    const fixture = createReadCacheFixtures()
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'interface-performance-synthetic'))
    await context.route('**/api/**', fixture.respond)
    await go(page, baseURL, `/projects/${ids.project}/board`)
    await page.getByText('Saved delivery ticket', { exact: true }).waitFor()
    await page.waitForFunction(() => Object.keys(localStorage)
      .filter((key) => key.split(':').at(-1)?.startsWith('nessie.read-cache.'))
      .some((key) => localStorage.getItem(key)?.includes('Saved delivery ticket')))
    return fixture
  } }),
  scenario('warm-navigation', 'Return to General through its link after visiting Planning', async ({ page, viewport }) => {
    if (viewport === 'phone') await page.getByRole('button', { name: 'Back to Channels', exact: true }).click()
    await page.locator(`a[href="/channels/${channels[0].id}"]`).filter({ visible: true }).first().click()
    await channelReady(page)
  }, { prepare: async ({ context, page, baseURL, viewport }) => {
    const fixture = await installBaselineFixture(context)
    await go(page, baseURL, `/channels/${channels[0].id}`)
    await channelReady(page)
    if (viewport === 'phone') await page.getByRole('button', { name: 'Back to Channels', exact: true }).click()
    await page.locator(`a[href="/channels/${channels[1].id}"]`).filter({ visible: true }).first().click()
    await page.getByText('Planning saved message', { exact: true }).waitFor()
    return fixture
  } }),
  scenario('idle-shell', 'Closed bell traffic after channel readiness, 60 seconds', async ({ page, baseURL }) => {
    await go(page, baseURL, `/channels/${channels[0].id}`)
    await channelReady(page)
  }, { idleMs: 60_000, samples: 1, warmups: 0 }),
  ...[[1, 1], [20, 100]].map(([products, news]) => scenario(`shell-${products}-products-${news}-news`,
    `Shell with ${products} products and ${news} large articles`, async ({ page, baseURL }) => {
      await go(page, baseURL, `/channels/${channels[0].id}`)
      await channelReady(page)
    }, { prepare: ({ context }) => installBaselineFixture(context, { products, news }) })),
  scenario('bell-open', 'Open the recent Alerts list after the Channels root is usable', async ({ page, baseURL }) => {
    await go(page, baseURL, '/channels')
    await page.getByText('General', { exact: true }).filter({ visible: true }).first().waitFor()
    await page.getByRole('button', { name: 'Alerts', exact: true }).filter({ visible: true }).first().click()
    await page.getByText('No alerts yet', { exact: true }).waitFor()
  }),
  ...[1, 100].map((news) => scenario(`news-${news}`, `${news} large news articles on the owning surface`,
    async ({ page, baseURL }) => {
      await go(page, baseURL, '/news')
      await page.getByText('Performance news 1', { exact: true }).waitFor()
    }, { prepare: ({ context }) => installBaselineFixture(context, { news }) })),
  ...[1, 25].map((threadRows) => scenario(`threads-${threadRows}`, `${threadRows} inbox cards fully rendered`,
    async ({ page, baseURL }) => {
      await go(page, baseURL, '/threads')
      for (let index = 1; index <= threadRows; index += 1) {
        await page.getByText(`Performance question ${index}`, { exact: true }).waitFor({ state: 'attached' })
        await page.getByText(`Performance answer ${index}`, { exact: true }).waitFor({ state: 'attached' })
      }
      await page.locator('[contenteditable="true"]').first().waitFor()
    }, { prepare: ({ context }) => installBaselineFixture(context, { threadRows }) })),
  scenario('channel-directory', 'Channels directory and its General doorway', async ({ page, baseURL }) => {
    await go(page, baseURL, '/channels')
    await page.getByText('General', { exact: true }).filter({ visible: true }).first().waitFor()
  }),
  ...[50, 500].map((cards) => scenario(`board-${cards}`, `${cards}-card board, first ticket usable`,
    async ({ page, baseURL }) => {
      await go(page, baseURL, `/projects/${ids.project}/board`)
      await page.getByText('Performance ticket 1', { exact: true }).waitFor()
      await page.getByText(`Performance ticket ${cards}`, { exact: true }).waitFor({ state: 'attached' })
    }, { prepare: ({ context }) => installBaselineFixture(context, { cards }) })),
  ...[100, 1000].map((pages) => scenario(`documents-${pages}`, `${pages}-record Documents tree`,
    async ({ page, baseURL }) => {
      await go(page, baseURL, `/knowledge-base/spaces/${spaceId}?view=tree`)
      await page.getByText('Performance document 1', { exact: true }).filter({ visible: true }).first().waitFor()
    }, { prepare: ({ context }) => installBaselineFixture(context, { pages }) })),
  scenario('agents', 'Agents directory with one long-prompt fixture', async ({ page, baseURL }) => {
    await go(page, baseURL, '/admin/agents')
    await page.getByText('Performance agent', { exact: true }).filter({ visible: true }).first().waitFor()
  }),
  scenario('apps', 'Apps integrations and its first service doorway', async ({ page, baseURL }) => {
    await go(page, baseURL, '/admin/apps')
    await page.getByTestId('integrations-verified-lead').waitFor()
    await page.getByTestId('integration-google-workspace').waitFor()
  }),
  scenario('settings', 'Profile identity and sign-out control usable', async ({ page, baseURL }) => {
    await go(page, baseURL, '/settings/profile')
    await page.getByText('Performance reader', { exact: true }).filter({ visible: true }).first().waitFor()
    await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor()
  }),
  scenario('uoa-member-denied', 'Synthetic UOA member in an independent team receives a denied read',
    async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, '/settings/profile')
      await page.getByText('UnlikeOtherAuthenticator', { exact: true }).waitFor()
      const status = await page.evaluate(async (id) => (await fetch(`/api/knowledge-base/pages/${id}`)).status,
        fixture.restrictedId)
      assert.equal(status, 403)
    }, { prepare: ({ context }) => installBaselineFixture(context, { role: 'member', team: 'independent', uoa: true }) }),
]

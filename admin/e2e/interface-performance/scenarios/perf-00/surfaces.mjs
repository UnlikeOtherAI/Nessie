import assert from 'node:assert/strict'
import { channels, ids, installBaselineFixture, installIdleActivitySocket, spaceId, uid } from './baseline-fixture.mjs'

const go = async (page, baseURL, path) => page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' })
const channelReady = (page) => page.getByText('General saved message', { exact: true }).waitFor()
const channelDoorway = (page, name) => page.getByRole('link', { name, exact: true })
  .or(page.getByRole('button', { name, exact: true })).filter({ visible: true }).first()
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
  scenario('saved-read-reload', 'Saved board paints while its live revalidation is held', async ({ page, fixture }) => {
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Saved delivery ticket', { exact: true }).waitFor()
      assert.ok(fixture.pending.some((path) => path.includes('/boards/') && path.endsWith('/tasks')))
    } finally { fixture.release() }
  }, { prepare: async ({ context, page, baseURL }) => {
    // Reuse the existing cache fixture so its exact saved-read contract stays owned there.
    const { createReadCacheFixtures } = await import('../../../read-cache/fixtures.mjs')
    const fixture = createReadCacheFixtures()
    let held = false
    let release
    const pending = []
    const barrier = new Promise((resolve) => { release = resolve })
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'interface-performance-synthetic'))
    await installIdleActivitySocket(context)
    await context.route('**/api/**', fixture.respond)
    await context.route('**/api/announcements/banner', (route) => route.fulfill({ json: { data: null } }))
    await context.route('**/api/projects/*/boards/*/tasks*', async (route) => {
      if (held) { pending.push(new URL(route.request().url()).pathname); await barrier }
      return fixture.respond(route)
    })
    await go(page, baseURL, `/projects/${ids.project}/board`)
    await page.getByText('Saved delivery ticket', { exact: true }).waitFor()
    await page.waitForFunction(() => Object.keys(localStorage)
      .filter((key) => key.split(':').at(-1)?.startsWith('nessie.read-cache.'))
      .some((key) => localStorage.getItem(key)?.includes('Saved delivery ticket')))
    // Admission reads remain live. Requiring a saved identity/team hierarchy
    // before content can paint would invalidate the UOA snapshot migration.
    held = true
    return { ...fixture, pending, release }
  } }),
  scenario('warm-navigation', 'Return to General through its link after visiting Planning', async ({ page, viewport }) => {
    if (viewport === 'phone') await page.getByRole('button', { name: 'Back to Channels', exact: true }).click()
    await channelDoorway(page, 'General').click()
    await channelReady(page)
  }, { prepare: async ({ context, page, baseURL, viewport }) => {
    const fixture = await installBaselineFixture(context)
    await go(page, baseURL, `/channels/${channels[0].id}`)
    await channelReady(page)
    if (viewport === 'phone') await page.getByRole('button', { name: 'Back to Channels', exact: true }).click()
    await channelDoorway(page, 'Planning').click()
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
  scenario('bell-open', 'Open Alerts through the viewport owning doorway after Channels is usable',
    async ({ page, baseURL, viewport }) => {
    await go(page, baseURL, '/channels')
    await channelDoorway(page, 'General').waitFor()
    if (viewport === 'phone') {
      await page.getByRole('button', { name: 'Account menu', exact: true }).filter({ visible: true }).first().click()
      await page.getByRole('link', { name: 'Alerts', exact: true }).click()
    } else await page.getByRole('button', { name: 'Alerts', exact: true }).filter({ visible: true }).first().click()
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
    await channelDoorway(page, 'General').waitFor()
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
      await page.locator(`[data-finder-row="${uid(1000)}"]`).filter({ visible: true }).first().waitFor()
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
    }, { prepare: ({ context }) => installBaselineFixture(context, { role: 'member', team: 'independent', uoa: true }),
      expectedConsoleErrors: [{ url: `/api/knowledge-base/pages/${uid(9999)}`,
        text: 'Failed to load resource: the server responded with a status of 403 (Forbidden)' }] }),
]

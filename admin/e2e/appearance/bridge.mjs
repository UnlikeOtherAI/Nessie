import assert from 'node:assert/strict'
import { adminUrl } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createAppearanceFixture } from './fixtures.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'

export const verifyShortcutNavigation = async browser => {
  for (const platform of ['browser', 'ios', 'android']) {
    const fixture = await createAppearanceFixture()
    fixture.preferences[0].navigationSections = { [fixture.teamId]: [
      `project:${fixture.projectId}`, 'admin', 'channels', 'comms', 'projects', 'knowledge', 'search',
    ] }
    const { context, page } = await createCommsPage(browser, fixture, 390, 900)
    if (platform !== 'browser') await context.addInitScript(platform => {
      window.__nessieNativeShell = { platform, formFactor: 'phone', navigation: 'tabs', navigationTabs: true,
        screenSections: ['channels', 'comms', 'projects', 'finance', 'dev', 'knowledge', 'admin', 'search'] }
      window.__appearanceMessages = []
      window.ReactNativeWebView = { postMessage: raw => window.__appearanceMessages.push(JSON.parse(raw)) }
    }, platform)
    try {
      await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
        headers: { 'access-control-allow-origin': '*' } }))
      await page.goto(`${adminUrl}/channels`)
      if (platform !== 'browser') {
        await page.waitForFunction(() => window.__appearanceMessages.some(message =>
          message.type === 'nessie:navigation-tabs' && message.tabs[0].id.startsWith('project:')))
        const tabs = await page.evaluate(() => window.__appearanceMessages.filter(message =>
          message.type === 'nessie:navigation-tabs').at(-1).tabs)
        assert.deepEqual(tabs.map(tab => tab.id), [
          ...fixture.preferences[0].navigationSections[fixture.teamId], 'finance', 'dev',
        ])
        assert.equal(tabs[0].title, 'Website launch')
      }
      const root = `/projects/${fixture.projectId}`
      const selectProject = () => platform === 'browser'
        ? page.locator('.mobile-tabbar').getByRole('button', { name: 'Website launch', exact: true }).click()
        : page.evaluate(path => window.__nessieSelectTab(path), root)
      await selectProject()
      await page.waitForURL(url => url.pathname === root)
      await waitForStackSettled(page)
      if (platform !== 'browser') await page.waitForFunction(id => window.__appearanceMessages.some(message =>
        message.type === 'nessie:screen' && message.section === 'projects' && message.path === `/projects/${id}`),
      fixture.projectId)
      const length = await page.evaluate(() => history.length)
      await selectProject()
      await waitForStackSettled(page)
      assert.equal(await page.evaluate(() => history.length), length, `${platform}: reselecting the project home is a no-op`)
      await page.getByRole('navigation', { name: 'Project sections', exact: true })
        .getByRole('link').filter({ hasText: 'Live numbers from the services this project connects.' }).click()
      await page.waitForURL(url => url.pathname === `${root}/dashboards`)
      await waitForStackSettled(page)
      const detailLength = await page.evaluate(() => history.length)
      await selectProject()
      await page.waitForURL(url => url.pathname === root)
      await waitForStackSettled(page)
      assert.equal(await page.evaluate(() => history.length), detailLength,
        `${platform}: reselecting a shortcut pops home without pushing another history entry`)
      await page.goBack()
      await page.waitForURL(url => url.pathname === '/channels')
    } finally { await context.close() }
  }
}

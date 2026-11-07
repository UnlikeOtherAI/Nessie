import assert from 'node:assert/strict'
import { adminUrl } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createAppearanceFixture } from './fixtures.mjs'

export const verifyNativeNavigationBridge = async browser => {
  for (const platform of ['ios', 'android']) {
    const fixture = await createAppearanceFixture()
    fixture.preferences[0].navigationSections = { [fixture.teamId]: [
      `project:${fixture.projectId}`, 'admin', 'channels', 'comms', 'projects', 'knowledge', 'search',
    ] }
    const { context, page } = await createCommsPage(browser, fixture, 390, 900)
    await context.addInitScript(platform => {
      window.__nessieNativeShell = { platform, formFactor: 'phone', navigation: 'tabs', navigationTabs: true,
        screenSections: ['channels', 'comms', 'projects', 'finance', 'dev', 'knowledge', 'admin', 'search'] }
      window.__appearanceMessages = []
      window.ReactNativeWebView = { postMessage: raw => window.__appearanceMessages.push(JSON.parse(raw)) }
    }, platform)
    try {
      await page.goto(`${adminUrl}/settings/appearance?tab=sections`)
      await page.waitForFunction(() => window.__appearanceMessages.some(message =>
        message.type === 'nessie:navigation-tabs' && message.tabs[0].id.startsWith('project:')))
      const tabs = await page.evaluate(() => window.__appearanceMessages.filter(message =>
        message.type === 'nessie:navigation-tabs').at(-1).tabs)
      assert.deepEqual(tabs.map(tab => tab.id), fixture.preferences[0].navigationSections[fixture.teamId])
      assert.equal(tabs[0].title, 'Website launch')
      await page.evaluate(path => window.__nessieSelectTab(path), `/projects/${fixture.projectId}`)
      await page.waitForURL(`**/projects/${fixture.projectId}`)
      await page.waitForFunction(id => window.__appearanceMessages.some(message =>
        message.type === 'nessie:screen' && message.section === 'projects' && message.path === `/projects/${id}`),
      fixture.projectId)
      await page.evaluate(() => window.__nessieSelectTab('/channels'))
      await page.waitForURL('**/channels')
    } finally { await context.close() }
  }
}

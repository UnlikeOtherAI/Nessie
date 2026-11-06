import { chromium } from 'playwright-core'
import { agents } from '../read-cache/menu-fixture.mjs'
import { fixtureToken } from './server.mjs'

export const openNativeCacheContext = async (profile) => {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true, viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'en-GB',
    args: ['--host-resolver-rules=MAP app.localhost 127.0.0.1'],
  })
  await context.addInitScript(({ token, agentIds }) => {
    window.__nessieNativeShell = { platform: 'android', formFactor: 'ipad' }
    window.ReactNativeWebView = { postMessage: () => undefined }
    window.__nessieNativeAdminOrigin = location.origin
    if (!localStorage.getItem('nessie.admin.token')) localStorage.setItem('nessie.admin.token', token)
    document.cookie = 'nessie.admin.projectsCollapsed=1;path=/'
    localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
      JSON.stringify(Object.fromEntries(agentIds.map((id) => [id, true]))))
  }, { token: fixtureToken(), agentIds: agents.map((agent) => agent.id) })
  return context
}

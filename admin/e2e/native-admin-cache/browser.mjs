import { chromium } from 'playwright-core'
import { composeShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { agents } from '../read-cache/menu-fixture.mjs'
import { fixtureToken } from './server.mjs'
import { setTimeout as delay } from 'node:timers/promises'

/** waitForFunction treats a Promise as truthy; protocol readiness is awaited here. */
export const waitForNativeCache = async (page, version, timeoutMs = 180_000) => {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await page.evaluate(async (version) => {
      const state = await new Promise((done) => {
        const target = navigator.serviceWorker.controller
        if (!target) { done(null); return }
        const channel = new MessageChannel()
        const timer = setTimeout(() => { channel.port1.close(); done(null) }, 1_000)
        channel.port1.onmessage = ({ data }) => {
          clearTimeout(timer); channel.port1.close(); done(data)
        }
        target.postMessage({ type: 'nessie.native-admin-cache', action: 'status' }, [channel.port2])
      })
      if (!state?.ok || state.active !== version) return state
      const release = await new Promise((done, reject) => {
        const request = indexedDB.open('nessie-native-admin-v1', 1)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const read = db.transaction('records').objectStore('records').get(`release:${version}`)
          read.onsuccess = () => { db.close(); done(read.result) }
          read.onerror = () => { db.close(); reject(read.error) }
        }
      })
      const cache = release && await caches.has(release.cacheName) ? await caches.open(release.cacheName) : null
      const present = new Set(cache ? (await cache.keys()).map((request) => new URL(request.url).pathname) : [])
      return { ...state, complete: Boolean(release?.files.length && release.files.every((path) => present.has(path))) }
    }, version)
    if (last?.ok && last.protocol === 1 && last.active === version && last.complete) return last
    await delay(100)
  }
  throw new Error(`Native cache did not become complete: ${JSON.stringify(last)}`)
}

export const openNativeCacheContext = async (profile, { viewport = { width: 1280, height: 800 },
  formFactor = 'ipad' } = {}) => {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true, viewport, reducedMotion: 'reduce', locale: 'en-GB',
    args: ['--host-resolver-rules=MAP app.localhost 127.0.0.1'],
  })
  await composeShellBoot(context)
  await context.addInitScript(({ token, agentIds, formFactor }) => {
    window.__nessieNativeShell = { platform: 'android', formFactor }
    window.ReactNativeWebView = { postMessage: () => undefined }
    window.__nessieNativeAdminOrigin = location.origin
    if (!localStorage.getItem('native-cache-fixture-initialized')) {
      localStorage.setItem('native-cache-fixture-initialized', '1')
      if (!localStorage.getItem('nessie.admin.token')) localStorage.setItem('nessie.admin.token', token)
    }
    document.cookie = 'nessie.admin.projectsCollapsed=1;path=/'
    localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
      JSON.stringify(Object.fromEntries(agentIds.map((id) => [id, true]))))
  }, { token: fixtureToken(), agentIds: agents.map((agent) => agent.id), formFactor })
  return context
}

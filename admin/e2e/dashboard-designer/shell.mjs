/** Exercise the installed shells' web contract without pretending this is a native binary test. */
export const installShell = async (context, name) => {
  if (name === 'desktop-app') {
    await context.addInitScript(() => {
      window.__nessieDesktopPlatform = 'windows'
      let nextId = 0
      const callbacks = new Map()
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => undefined }
      window.__TAURI_INTERNALS__ = {
        invoke: async (command) => {
          if (command === 'plugin:event|listen') return ++nextId
          if (command === 'plugin:window|is_maximized' || command === 'plugin:window|is_fullscreen') return false
          return null
        },
        metadata: { currentWebview: { label: 'main', windowLabel: 'main' }, currentWindow: { label: 'main' } },
        transformCallback: (callback) => { callbacks.set(++nextId, callback); return nextId },
        unregisterCallback: (id) => callbacks.delete(id),
      }
    })
  }
  if (!['ios', 'android', 'ipad'].includes(name)) return
  await context.addInitScript((name) => {
    window.__nessieNativeShell = { platform: name === 'android' ? 'android' : 'ios', formFactor: name === 'ipad' ? 'ipad' : 'phone' }
    window.__dashboardBars = []
    window.ReactNativeWebView = { postMessage: (raw) => {
      const message = JSON.parse(raw)
      if (message.type === 'nessie:screen-bar') window.__dashboardBars.push(message)
    } }
  }, name)
}

export const nativeAction = async (page, id) => {
  await page.waitForFunction((id) => window.__dashboardBars?.findLast((entry) => entry.layerKey !== 'shell')
    ?.bar?.items?.some((item) => item.id === id), id)
  await page.evaluate((id) => {
    const bar = window.__dashboardBars.findLast((entry) => entry.layerKey !== 'shell')
    window.__nessieScreenBarAction(bar.layerKey, id)
  }, id)
}

export const nativeBack = async (page, name) => {
  await page.waitForFunction(() => window.__dashboardBars?.findLast((entry) => entry.layerKey !== 'shell')?.bar?.leading?.kind === 'back')
  await page.evaluate((name) => {
    if (name === 'android') window.__nessieNativeBack()
    else window.__nessieScreenBarBack(window.__dashboardBars.findLast((entry) => entry.layerKey !== 'shell').layerKey)
  }, name)
}

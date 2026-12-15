import { logExtensionFault } from './error-logging.js'

const nativeHost = 'works.nessie.executor.browser'
let active = null

const clear = async (session) => {
  if (active !== session) return
  active = null
  session.port.disconnect()
  await chrome.debugger.detach({ tabId: session.tabId }).catch(() => undefined)
  // Badge operations on a removed tab can reject.
  await chrome.action.setBadgeText({ text: '', tabId: session.tabId }).catch(() => undefined)
}

const post = (session, frame) => {
  if (active !== session) return
  try {
    session.port.postMessage(frame)
  } catch {
    logExtensionFault('native_post_failed')
  }
}

const clearSafely = (session) => clear(session).catch(() => logExtensionFault('tab_cleanup_failed'))

const attachCurrentTab = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined || !/^https:\/\//.test(tab.url ?? '')) return
  if (active) await clearSafely(active)
  const port = chrome.runtime.connectNative(nativeHost)
  const session = { port, tabId: tab.id }
  active = session
  port.onDisconnect.addListener(() => {
    // Chrome exposes lastError only during this callback.
    void chrome.runtime.lastError
    void clearSafely(session)
  })
  port.onMessage.addListener((frame) => {
    if (!frame || typeof frame.type !== 'string') {
      logExtensionFault('native_frame_invalid')
      return
    }
    if (frame.type === 'connected_browser.stop') {
      void clearSafely(session)
    } else if (['connected_browser.observe', 'connected_browser.act'].includes(frame.type)) {
      // Only typed commands are accepted. No arbitrary DevTools calls are forwarded.
      post(session, { type: 'connected_browser.rejected', reason: 'typed_handler_unavailable' })
    }
  })
  try {
    await chrome.debugger.attach({ tabId: session.tabId }, '1.3')
    if (active !== session) {
      if (active?.tabId !== session.tabId) await chrome.debugger.detach({ tabId: session.tabId }).catch(() => undefined)
      return
    }
    await chrome.action.setBadgeText({ text: 'ON', tabId: session.tabId })
    await chrome.action.setBadgeBackgroundColor({ color: '#b45309', tabId: session.tabId })
    post(session, { type: 'connected_browser.tab_selected', tabId: session.tabId })
  } catch {
    if (active === session) logExtensionFault('tab_attach_failed')
    await clearSafely(session)
  }
}

chrome.action.onClicked.addListener(() => { void attachCurrentTab().catch(() => logExtensionFault('tab_attach_failed')) })
chrome.tabs.onRemoved.addListener((tabId) => {
  const session = active
  if (session?.tabId !== tabId) return
  post(session, { type: 'connected_browser.stopped' })
  void clearSafely(session)
})

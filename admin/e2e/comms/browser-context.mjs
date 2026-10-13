// The Comms suites share the same signed-in, test-scoped browser boundary.
export const createCommsPage = async (browser, fixture, width, height, nativeTablet = false) => {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
    hasTouch: nativeTablet || width <= 390 })
  if (nativeTablet) {
    await context.addInitScript(() => {
      window.__nessieNativeShell = { platform: 'android', formFactor: 'tablet' }
      window.ReactNativeWebView = { postMessage: () => {} }
    })
  }
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  page.setDefaultNavigationTimeout(60_000)
  return { context, page }
}


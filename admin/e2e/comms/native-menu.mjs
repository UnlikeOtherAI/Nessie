// Clients remains reachable through the native iPhone tab and clears its bar.
const assert = (value, message) => { if (!value) throw new Error(message) }

export const walkNativeClientsMenu = async ({ adminUrl, browser, createCommsFixtures, createPage, shot }) => {
  // The iPhone app draws its own bar and no web header, so a menu behind the
  // header's drawer doorway could never open there: the tab lands on it.
  const iosFixture = createCommsFixtures()
  const ios = await createPage(browser, iosFixture, 390, 844)
  await ios.context.addInitScript(() => {
    window.__nessieScreenBars = []
    window.__nessieNativeShell = { formFactor: 'phone', platform: 'ios' }
    window.ReactNativeWebView = {
      postMessage: (raw) => {
        try {
          const message = JSON.parse(raw)
          if (message.type === 'nessie:screen-bar') window.__nessieScreenBars.push(message)
        } catch { /* not a bar message */ }
      },
    }
  })
  await ios.page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
  const iosMenu = ios.page.getByRole('navigation', { name: 'Clients' })
  await iosMenu.locator('a[href="/comms/inbox?view=all"]').waitFor()
  // The app injects its tab bar's height (49pt bar + 34pt home indicator);
  // the menu's last rows must end above it, not under the glass.
  await ios.page.addStyleTag({ content: ':root { --nessie-native-phone-tabbar-clearance: 83px; }' })
  const customerRecords = iosMenu.getByRole('link', { name: 'Customer records' })
  await customerRecords.scrollIntoViewIfNeeded()
  const rowBottom = (await customerRecords.boundingBox()).y + (await customerRecords.boundingBox()).height
  assert(rowBottom <= 844 - 83, `Customer records ends at ${rowBottom}px, under the iPhone tab bar`)
  await shot(ios.page, 'clients-tab-iphone-app')
  await iosMenu.locator('a[href="/comms/inbox?view=all"]').click()
  await ios.page.waitForURL((url) => url.pathname === '/comms/inbox')
  await ios.page.getByText('Casey Morgan').first().waitFor()
  // The native bar's Back is what returns to the menu there.
  await ios.page.waitForFunction(() => window.__nessieScreenBars
    .some((message) => message.back?.label === 'Back to Clients'))
  await shot(ios.page, 'inbox-iphone-app')
  await ios.context.close()
}

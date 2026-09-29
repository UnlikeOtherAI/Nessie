#!/usr/bin/env node
// Real database journeys for the shared phone descriptor and tablet shell row.
// Headless browser contexts exercise the real admin with native shell probes;
// native builds separately prove the React Native renderer.
import { mkdir, rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { databaseUrl } from '../navigation/lib/config.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { clickChannelRow, edgeSwipe, gotoChannels, gotoPath } from '../navigation/lib/page.mjs'

const SHOTS = fileURLToPath(new URL('../screenshots/ios-nav-bar/', import.meta.url))

const reachable = (url) => new Promise((resolve) => {
  let target
  try { target = new URL(url) } catch { resolve(false); return }
  const socket = connect({ host: target.hostname || '127.0.0.1', port: Number(target.port || 5432) })
  const finish = (value) => { socket.destroy(); resolve(value) }
  socket.setTimeout(3_000)
  socket.once('connect', () => finish(true))
  socket.once('timeout', () => finish(false))
  socket.once('error', () => finish(false))
})

// The two globals the shell injects, plus a recorder in place of the native
// message channel. Installed before any script runs, because the admin reads
// them during its first render.
const installShell = (page, platform = 'ios') => page.addInitScript((nativePlatform) => {
  window.__nessieScreenBarMessages = []
  window.__nessieScreenTransitions = []
  window.__nessieNativeShell = { formFactor: 'phone', platform: nativePlatform }
  window.ReactNativeWebView = {
    postMessage: (raw) => {
      try {
        const message = JSON.parse(raw)
        if (message.type === 'nessie:screen-bar') window.__nessieScreenBarMessages.push(message)
        if (message.type === 'nessie:screen-transition') window.__nessieScreenTransitions.push(message)
      } catch { /* not ours */ }
    },
  }
}, platform)

const lastBar = (page) => page.evaluate(() => {
  const messages = window.__nessieScreenBarMessages ?? []
  return messages.findLast((message) => message.layerKey !== 'shell') ?? null
})

const transitions = (page) => page.evaluate(() => window.__nessieScreenTransitions ?? [])

const checks = []
const check = (label, passed, detail = '') => {
  checks.push({ detail, label, passed })
  console.log(`  ${passed ? '✓' : '✗'} ${label}${passed || !detail ? '' : ` — ${detail}`}`)
}

const main = async () => {
  const database = databaseUrl()
  if (!database || !(await reachable(database))) {
    console.log('ios-nav-bar e2e: SKIPPED — no reachable DATABASE_URL')
    process.exit(0)
  }
  await rm(SHOTS, { force: true, recursive: true })
  await mkdir(SHOTS, { recursive: true })

  let api = null
  let admin = null
  let browser = null
  try {
    api = await startApi()
    admin = await startAdmin()
    const seed = await seedTeam(api)
    browser = await launchBrowser()

    // ---- 1. Mobile Safari, unchanged ------------------------------------
    const web = await openViewportContext(browser, { name: 'phone', token: seed.token })
    const webPage = await web.newPage()
    await gotoChannels(webPage.page)
    await gotoPath(webPage.page, `/channels/${seed.channels[0].id}`)
    await webPage.page.waitForSelector('[data-phone-navigation-layer="current"] h1')
    const safari = await webPage.page.evaluate(() => {
      const layer = document.querySelector('[data-phone-navigation-layer="current"]:not([aria-hidden="true"])')
      const heading = layer?.querySelector('h1')
      return {
        // The screen's own actions, read off the DOM, so the bar is measured
        // against the real thing rather than a number written in a comment.
        // Read only the current screen: retained roots keep their own controls
        // mounted beneath it. A narrow viewport
        // may have folded some into the overflow popover, which is not in the
        // DOM until opened, so this is a subset and the assertion below is
        // "every one of these reached the bar", not an equality.
        actionIds: [...(layer?.querySelectorAll('header [data-page-header-action]') ?? [])]
          .map((node) => node.getAttribute('data-page-header-action'))
          .filter((id) => typeof id === 'string' && id.length > 0),
        headingText: heading?.textContent?.trim() ?? '',
        // The web Back doorway the header has always drawn.
        hasDoorway: Boolean(layer?.querySelector('header button[aria-label], [aria-label^="Back"]')),
        headingVisible: Boolean(heading && !heading.className.includes('sr-only')),
      }
    })
    await webPage.page.screenshot({ path: `${SHOTS}safari-detail.png` })
    check(
      'mobile Safari keeps its visible header and Back doorway',
      safari.headingVisible && safari.hasDoorway,
      JSON.stringify(safari),
    )
    const safariActionIds = [...new Set(safari.actionIds)].sort()
    check(
      'the Safari header exposes actions to compare the bar against',
      safariActionIds.length > 0,
      JSON.stringify(safariActionIds),
    )
    await webPage.close()
    await web.close()

    // ---- 2. Inside the iOS shell ----------------------------------------
    const shell = await openViewportContext(browser, { name: 'phone', token: seed.token })
    const app = await shell.newPage()
    // Installed on the page before any navigation, so the admin sees the
    // shell globals during its very first render rather than after one.
    await installShell(app.page)
    await gotoChannels(app.page)
    await app.page.waitForTimeout(400)
    const rootBar = await lastBar(app.page)
    await app.page.screenshot({ path: `${SHOTS}shell-root.png` })
    check(
      'a tab root publishes a bar naming a layer, with no Back',
      // Not merely `back === null`: the bridge posts that for *no* descriptor
      // too, so without the layer key this passes when nothing published.
      rootBar?.bar?.leading?.kind === 'team' && rootBar.bar.items.some((item) => item.id === 'account') && typeof rootBar.layerKey === 'string',
      JSON.stringify(rootBar),
    )

    // Reload the hosted document as WebKit does after content-process death.
    // The native shell survives; the new page must publish its root layer
    // again so the workspace/account controls can return.
    await app.page.reload()
    await app.page.waitForFunction(() =>
      (window.__nessieScreenBarMessages ?? []).some((message) =>
        typeof message.layerKey === 'string' && message.bar?.leading?.kind === 'team'))
    const reloadedRootBar = await lastBar(app.page)
    check(
      'a document reload republishes the root bar',
      reloadedRootBar?.bar?.leading?.kind === 'team'
        && reloadedRootBar.layerKey === rootBar?.layerKey,
      JSON.stringify(reloadedRootBar),
    )

    // The native avatar sits above the WebView. Its shared web menu must
    // appear directly below that band, against the phone's right edge.
    await app.page.waitForFunction(() => typeof window.__nessieToggleAccountMenu === 'function')
    await app.page.evaluate(() => window.__nessieToggleAccountMenu())
    const accountMenu = app.page.getByRole('menu', { name: 'Account menu', exact: true })
    await accountMenu.waitFor({ state: 'visible' })
    const accountBounds = await accountMenu.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return { right: rect.right, top: rect.top, viewportWidth: window.innerWidth }
    })
    await app.page.screenshot({ path: `${SHOTS}shell-account-menu.png` })
    check(
      'the iOS account menu opens at the top-right of the WebView',
      accountBounds.top <= 24 && accountBounds.right >= accountBounds.viewportWidth - 16,
      JSON.stringify(accountBounds),
    )
    await app.page.evaluate(() => window.__nessieToggleAccountMenu())
    await accountMenu.waitFor({ state: 'hidden' })

    // A real push from the root, not a second page load: the layer comparison
    // below is only meaningful if both layers came from one document.
    await clickChannelRow(app.page, seed.channels[0].label ?? seed.channels[0].slug)
    await app.page.waitForTimeout(900)
    const detailBar = await lastBar(app.page)
    const detail = await app.page.evaluate(() => {
      const layer = document.querySelector('[data-phone-navigation-layer="current"]:not([aria-hidden="true"])')
      const heading = layer?.querySelector('h1')
      return {
        headingCount: layer?.querySelectorAll('h1').length ?? 0,
        headingText: heading?.textContent?.trim() ?? '',
        srOnly: Boolean(heading?.className.includes('sr-only')),
      }
    })
    await app.page.screenshot({ path: `${SHOTS}shell-detail.png` })
    check(
      'the shell draws no visible web header',
      detail.srOnly,
      JSON.stringify(detail),
    )
    check(
      'the settle still finds exactly one h1 with the screen title',
      detail.headingCount === 1 && detail.headingText === detailBar?.bar?.title,
      JSON.stringify(detail),
    )
    check(
      'a detail publishes its title and a named Back',
      Boolean(detailBar && detailBar.bar?.title && detailBar.bar?.leading?.kind === 'back' && detailBar.bar.leading.label),
      JSON.stringify(detailBar),
    )
    check(
      'the bar is keyed by the stack layer, not the pathname',
      typeof detailBar?.layerKey === 'string' && detailBar.layerKey.split(':').length >= 3,
      String(detailBar?.layerKey),
    )
    check(
      'the pushed detail names a different layer than the root beneath it',
      Boolean(rootBar && detailBar && rootBar.layerKey !== detailBar.layerKey),
      `${rootBar?.layerKey} vs ${detailBar?.layerKey}`,
    )

    // The bar has to move with the layers, so the push announces itself. It
    // fires from the viewport's layout effect, before the incoming layer has
    // mounted — which is why the native side fills that lane late rather than
    // waiting for it.
    const pushTransitions = await transitions(app.page)
    const push = pushTransitions[pushTransitions.length - 1] ?? null
    check(
      'a push announces the transition, naming both layers and a duration',
      Boolean(push)
        && push.direction === 'forward'
        && push.from === rootBar?.layerKey
        && push.to === detailBar?.layerKey
        && typeof push.durationMs === 'number',
      JSON.stringify(push),
    )

    // Rule zero: the header's actions are not decoration. Hiding the web
    // header without carrying them across would make them unreachable. The
    // count to beat is the same screen's own actions in Safari, read from the
    // DOM there rather than written down here.
    const barActionIds = (detailBar?.bar?.items ?? []).map((entry) => entry.id).sort()
    check(
      'every action the web header rendered survives into the bar',
      safariActionIds.every((id) => barActionIds.includes(id)),
      `safari ${JSON.stringify(safariActionIds)} vs bar ${JSON.stringify(barActionIds)}`,
    )

    // ---- 3. The reported gesture ----------------------------------------
    await edgeSwipe(app.page)
    await app.page.waitForTimeout(900)
    const afterSwipe = await lastBar(app.page)
    await app.page.screenshot({ path: `${SHOTS}shell-after-swipe.png` })
    check(
      'a back swipe returns the bar to the root layer it revealed',
      Boolean(afterSwipe && afterSwipe.bar?.leading?.kind === 'team' && afterSwipe.layerKey === rootBar?.layerKey),
      JSON.stringify(afterSwipe),
    )
    const swipeTransitions = await transitions(app.page)
    const settle = swipeTransitions[swipeTransitions.length - 1] ?? null
    check(
      'the swipe announces its own settle, over the travel that remains',
      // `startTransition` never fires for a swipe-committed pop: the viewport
      // suppresses the route animation this gesture already ran. Without this
      // the bar would sit still through the one motion the bug was reported
      // against.
      Boolean(settle)
        && settle !== push
        && settle.direction === 'back'
        && settle.from === detailBar?.layerKey
        && settle.to === rootBar?.layerKey,
      JSON.stringify(settle),
    )
    check(
      'the root it returns to carries no detail actions',
      JSON.stringify(afterSwipe?.bar?.items.map((entry) => entry.id))
        === JSON.stringify(rootBar?.bar?.items.map((entry) => entry.id)),
      JSON.stringify(afterSwipe?.bar?.items.map((entry) => entry.id)),
    )
    // ---- 4. Docs owns New and Sort in its descriptor, including at root.
    const docs = await shell.newPage()
    await installShell(docs.page)
    await gotoPath(docs.page, '/knowledge-base')
    await docs.page.waitForSelector('h1')
    await docs.page.waitForTimeout(600)
    const docsBar = await lastBar(docs.page)
    await docs.page.screenshot({ path: `${SHOTS}shell-docs-root.png` })
    check('the Docs root publishes team, New, Sort and account without Focus',
      docsBar?.bar?.leading?.kind === 'team'
        && ['new', 'sort', 'account'].every((id) => docsBar.bar.items.some((item) => item.id === id))
        && !docsBar.bar.items.some((item) => item.id === 'focus'), JSON.stringify(docsBar))
    check('the Docs root keeps its accessible heading without a duplicate toolbar',
      await docs.page.locator('h1.sr-only').count() > 0
        && await docs.page.locator('header [data-page-header-action="new"]').count() === 0)
    // A native menu draws its own rows, then sends only the chosen entry.
    await docs.page.evaluate(({ layerKey }) => window.__nessieScreenBarAction(layerKey, 'new', 'new-folder'), docsBar)
    await docs.page.getByRole('dialog').waitFor({ state: 'visible' })
    check('the root New menu entry reaches the shared create-space dialog', true)
    await docs.page.keyboard.press('Escape')

    const spaceName = 'Navigation E2E Space'
    const spaces = await call('/api/knowledge-base/spaces', { token: seed.token })
    if (!spaces.some((space) => space.name === spaceName)) {
      await call('/api/knowledge-base/spaces', {
        body: { name: spaceName, visibility: 'team' },
        method: 'POST',
        token: seed.token,
      })
      await docs.page.reload()
      await docs.page.waitForSelector('h1')
    }
    await docs.page.getByText(spaceName, { exact: true }).first().click()
    await docs.page.waitForFunction(
      () => window.location.pathname.startsWith('/knowledge-base/spaces/'),
    )
    await docs.page.waitForTimeout(900)
    const spaceBar = await lastBar(docs.page)
    const spaceBarIds = (spaceBar?.bar?.items ?? []).map((entry) => entry.id)
    await docs.page.screenshot({ path: `${SHOTS}shell-docs-space.png` })
    check(
      'a space hands its New and Sort to the native bar, beside a named Back',
      spaceBar?.bar?.leading?.kind === 'back' && spaceBarIds.includes('new') && spaceBarIds.includes('sort'),
      JSON.stringify(spaceBar),
    )
    if (docs.errors.length > 0) console.log(`      page errors: ${docs.errors.slice(0, 3).join(' | ')}`)
    await docs.close()

    // Both phone platforms rotate into the descriptor-driven tablet shell row.
    for (const platform of ['ios', 'android']) {
      const rotating = await shell.newPage()
      await installShell(rotating.page, platform)
      await gotoChannels(rotating.page)
      await rotating.page.waitForFunction(() => window.__nessieScreenBarMessages
        ?.findLast((message) => message.layerKey !== 'shell')?.bar?.leading?.kind === 'team')
      const phone = await lastBar(rotating.page)
      check(`${platform} Channels phone root carries the four shell controls`,
        ['recents', 'alerts', 'focus', 'account'].every((id) => phone.bar.items.some((item) => item.id === id)))
      await gotoPath(rotating.page, `/channels/${seed.channels[0].id}`)
      await rotating.page.setViewportSize({ width: 840, height: 1180 })
      await rotating.page.waitForFunction(() => window.__nessieScreenBarMessages
        ?.findLast((message) => message.layerKey === 'shell')?.bar?.items?.some((item) => item.id === 'search'))
      const tablet = await rotating.page.evaluate(() => window.__nessieScreenBarMessages
        .findLast((message) => message.layerKey === 'shell'))
      check(`${platform} split publishes history, search, help, Alerts, Focus and account under shell`,
        tablet.bar.leading?.kind === 'team'
          && JSON.stringify(tablet.bar.items.map((item) => item.id)) === JSON.stringify([
            'back', 'forward', 'recents', 'search', 'help', 'alerts', 'focus', 'account',
          ]), JSON.stringify(tablet))
      check(`${platform} split keeps the conversation web header`,
        await rotating.page.locator('header h1').count() > 0)
      await rotating.page.evaluate(() => window.__nessieScreenBarAction('shell', 'search'))
      await rotating.page.getByRole('dialog', { name: 'Search', exact: true }).waitFor()
      check(`${platform} shell Search reaches its existing overlay`, true)
      await rotating.page.keyboard.press('Escape')
      await rotating.page.screenshot({ path: `${SHOTS}${platform}-tablet-shell.png` })
      await rotating.page.setViewportSize({ width: 390, height: 844 })
      await rotating.page.waitForFunction(() => {
        const messages = window.__nessieScreenBarMessages
        return messages?.findLast((message) => message.layerKey === 'shell')?.bar === null
          && typeof messages.findLast((message) => message.layerKey !== 'shell')?.layerKey === 'string'
      })
      check(`${platform} return to single retires shell and publishes a live screen bar`, true)
      check(`${platform} rotation produces no page errors`, rotating.errors.length === 0,
        JSON.stringify(rotating.errors))
      await rotating.close()
    }

    if (app.errors.length > 0) console.log(`      page errors: ${app.errors.slice(0, 3).join(' | ')}`)
    await app.close()
    await shell.close()
  } finally {
    if (browser) await browser.close()
    await stopProcess(admin)
    await stopProcess(api)
  }

  const failed = checks.filter((entry) => !entry.passed)
  console.log(`\nios-nav-bar e2e: ${checks.length - failed.length}/${checks.length} checks passed`)
  process.exit(failed.length === 0 ? 0 : 1)
}

main().catch((error) => { console.error(error); process.exit(1) })

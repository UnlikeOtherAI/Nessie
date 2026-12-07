import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { applyPackageDelta } from '@nessie/schemas'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { feed, dropLanes, people, frame } from '../collab-presence/fixture.mjs'
import { verifyWireframeMenuScopes } from './file-menu-scopes.mjs'
import { createWireframeFixture, installWireframeFixture, publishPackage,
  documentId, spaceId, siblingId, deniedSiblingId } from './fixture.mjs'

const output = process.env.WIREFRAME_EVIDENCE_DIR
if (!output) throw new Error('Set WIREFRAME_EVIDENCE_DIR outside the checkout')
const baseline = process.env.WIREFRAME_BASELINE === '1'
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1440, 390]) {
    const state = createWireframeFixture()
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    const observerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await installWireframeFixture(context, state, { baseline })
    await installWireframeFixture(observerContext, state)
    const page = await context.newPage()
    const observer = await observerContext.newPage()
    const errors = []
    const securityErrors = []
    const consoleErrors = []
    for (const tab of [page, observer]) {
      tab.setDefaultTimeout(30_000); tab.setDefaultNavigationTimeout(120_000)
      tab.on('pageerror', error => errors.push(String(error)))
      tab.on('console', message => {
        if (message.type() === 'error') consoleErrors.push(message.text())
        if (message.text().includes('Content Security Policy')) securityErrors.push(message.text())
      })
    }
    const capture = async name => {
      await page.screenshot({ path: resolve(output, `${baseline ? 'before' : 'after'}-${width}-${name}.png`),
        fullPage: true, animations: 'disabled' })
    }
    const preview = tab => tab.frameLocator('[data-testid="wireframe-preview"]')
    const expectText = (tab, text) => preview(tab).getByText(text, { exact: true }).first().waitFor()
    const openFiles = async () => {
      if (width >= 1024) return
      const button = page.getByRole('button', { name: 'Files', exact: true })
      if (await button.isVisible()) await button.click()
      else {
        await page.getByRole('button', { name: 'More page actions', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Files', exact: true }).click()
      }
    }
    const selectFile = async path => {
      await openFiles()
      await page.locator(`[data-wireframe-file="${path}"]:visible`).click()
      await page.waitForURL(url => url.searchParams.get('wfFile') === path)
    }
    const openChat = async () => {
      if (width < 1024) {
        await page.getByRole('button', { name: 'More page actions', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Edit with agent', exact: true }).click()
      } else await page.getByRole('button', { name: 'Edit with agent', exact: true }).click()
    }
    try {
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=${width < 1024 ? 'columns' : 'tree'}`)
      await page.getByRole('button', { name: 'New', exact: true }).first().waitFor()
      // Vite's startup preamble is inline; enforce the hosted script policy
      // after startup, before creating the iframe and loading its runtime.
      await page.evaluate(() => {
        const policy = document.createElement('meta')
        policy.httpEquiv = 'Content-Security-Policy'; policy.content = "script-src 'self'"
        document.head.append(policy)
      })
      await page.getByRole('button', { name: 'New', exact: true }).first().click()
      await page.getByRole('menuitem', { name: 'Wireframe', exact: true }).click()
      const dialog = page.getByTestId('wireframe-create-dialog')
      await dialog.getByRole('textbox').fill('Website')
      await dialog.getByRole('button', { name: 'Create', exact: true }).click()
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      if (baseline) {
        await capture('cards')
        await page.getByTestId('wireframe-page-select').selectOption('about')
        await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
        state.pages.push(page)
        await page.getByRole('radio', { name: 'Lines', exact: true }).click()
        state.content.files['content/components.yaml'] = state.content.files['content/components.yaml']
          .replace('Shared footer', 'Changed on another device')
        state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
        await publishPackage(state)
        await expectText(page, 'Changed on another device')
        const peer = frame({ clientId: crypto.randomUUID(), person: people[0], resourceId: documentId, mode: 'editing' })
        peer.location.surface = 'wireframe'; peer.location.anchor = { kind: 'file', path: 'content/pages/home.yaml' }
        await feed(page, [['collab.presence', peer]])
        await page.locator('[data-testid="collab-presence-tile"]:visible').waitFor()
        await capture('lines-presence')
        await page.getByRole('radio', { name: 'Cards', exact: true }).click()
        state.content.files['content/components.yaml'] = state.content.files['content/components.yaml']
          .replace('Changed on another device', 'Recovered after reconnect')
        state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
        await publishPackage(state)
        await expectText(page, 'Recovered after reconnect')
        await openChat()
        const drawer = page.locator('[data-testid="workspace-drawer"]:visible')
        await drawer.getByRole('textbox').fill('Change this reusable component')
        const sent = page.waitForResponse(response => response.url().endsWith('/messages')
          && response.request().method() === 'POST')
        await drawer.getByRole('button', { name: 'Send message', exact: true }).click()
        await sent
        await capture('private-chat')
        if (width >= 1024) {
          const columns = new URL(page.url()); columns.searchParams.set('view', 'columns')
          await page.goto(columns.href)
          await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
          await capture('columns')
        }
        results.push({ width, baseline, errors }); continue
      }
      assert.equal(await page.getByTestId('wireframe-page-select').count(), 0)
      await page.waitForURL(url => url.searchParams.get('wfFile') === 'content/pages/home.yaml')
      assert.equal(state.content.settings.mode, 'card')
      await capture('cards')
      if (width < 1024) {
        await openFiles(); await capture('files')
        await page.locator('[data-wireframe-file="content/pages/home.yaml"]:visible').click()
      }
      await selectFile('content/pages/about.yaml')
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      await page.reload()
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      await page.goBack()
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      const aboutLink = preview(page).getByRole('link', { name: 'About', exact: true })
      assert.equal(await aboutLink.getAttribute('href'), '#')
      await aboutLink.click()
      await page.waitForURL(url => url.searchParams.get('wfFile') === 'content/pages/about.yaml')
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      // A menu entry for a route the sibling package owns is a link, and following it opens that package.
      const home = JSON.parse(state.content.files['content/pages/home.yaml'])
      home.page.slots[0].content.push({ id: 'home_menu', component: 'menu',
        props: { items: [{ label: 'Open Sklad module', route: 'sklad' }] } })
      home.page.slots[0].content.push({ id: 'home_table', component: 'table', props: {
        columns: [{ key: 'name', label: 'Page', kind: 'link' }],
        rows: [
          [{ text: 'About from table', route: 'about' }],
          { name: 'Sklad from table', _links: { name: 'sklad' } },
          { name: { text: 'Unavailable page', route: 'missing' } },
          { name: 'Plain cell', _route: 'about' },
        ],
      } })
      state.content.files['content/pages/home.yaml'] = JSON.stringify(home)
      state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
      state.pages.push(page)
      await publishPackage(state)
      for (const listing of state.listings) {
        listing.push(state.sibling, { ...state.sibling, id: deniedSiblingId, title: 'Unavailable sibling' })
      }
      await page.reload()
      await selectFile('content/pages/home.yaml')
      const aboutCell = preview(page).getByRole('link', { name: 'About from table', exact: true })
      assert.equal(await aboutCell.getAttribute('href'), '#')
      if (width < 1024) await aboutCell.tap()
      else await aboutCell.press('Enter')
      await page.waitForURL(url => url.searchParams.get('wfFile') === 'content/pages/about.yaml')
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      await page.goBack()
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      for (const text of ['Unavailable page', 'Plain cell']) {
        await expectText(page, text)
        assert.equal(await preview(page).getByRole('link', { name: text, exact: true }).count(), 0)
      }
      const beforeSibling = page.url()
      const siblingCell = preview(page).getByRole('link', { name: 'Sklad from table', exact: true })
      await siblingCell.waitFor()
      assert.ok(state.siblingRouteReads > 0)
      assert.equal(state.siblingBodyReads, 0)
      await siblingCell.click()
      await page.waitForURL(url => url.pathname.endsWith(`/${siblingId}`)
        && url.searchParams.get('wfFile') === 'content/pages/sklad.yaml')
      await preview(page).getByRole('heading', { name: 'Sklad module', exact: true }).waitFor()
      assert.ok(state.siblingBodyReads > 0)
      await page.goBack()
      await page.waitForURL(beforeSibling)
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      const stockLink = preview(page).getByRole('link', { name: 'Open Sklad module', exact: true })
      await stockLink.waitFor()
      await stockLink.click()
      await page.waitForURL(url => url.pathname.endsWith(`/${siblingId}`))
      await preview(page).getByRole('heading', { name: 'Sklad module', exact: true }).waitFor()
      await page.goto(beforeSibling)
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      await stockLink.waitFor()
      const originalParent = state.sibling.parentPageId
      state.sibling.parentPageId = deniedSiblingId
      await stockLink.click()
      await stockLink.waitFor({ state: 'detached' })
      assert.equal(page.url(), beforeSibling)
      state.sibling.parentPageId = originalParent
      state.pages.pop()
      await selectFile('content/pages/about.yaml')
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      const openFullscreen = async () => {
        const button = page.getByRole('button', { name: 'Fullscreen', exact: true })
        if (await button.isVisible()) await button.click()
        else {
          await page.getByRole('button', { name: 'More page actions', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Fullscreen', exact: true }).click()
        }
        await page.getByTestId('wireframe-fullscreen').waitFor()
      }
      await openFullscreen()
      assert.equal(new URL(page.url()).searchParams.get('wfFullscreen'), '1')
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      await capture('fullscreen')
      await preview(page).getByRole('link', { name: 'Home', exact: true }).click()
      await page.waitForURL(url => url.searchParams.get('wfFile') === 'content/pages/home.yaml')
      assert.equal(new URL(page.url()).searchParams.get('wfFullscreen'), '1')
      // Keys pressed inside the sandboxed preview stay in the preview; focus the bar first.
      await page.getByTestId('wireframe-fullscreen').locator('span').first().click()
      await page.keyboard.press('Escape')
      await page.getByTestId('wireframe-fullscreen').waitFor({ state: 'detached' })
      assert.equal(new URL(page.url()).searchParams.get('wfFullscreen'), null)
      await openFullscreen()
      await page.getByRole('button', { name: 'Exit fullscreen', exact: true }).click()
      await page.getByTestId('wireframe-fullscreen').waitFor({ state: 'detached' })
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      await selectFile('content/pages/about.yaml')
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      const observerUrl = new URL(page.url()); observerUrl.searchParams.set('wfFile', 'content/pages/home.yaml')
      await observer.goto(observerUrl.href)
      await preview(observer).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      state.pages.push(page, observer)
      await page.getByRole('radio', { name: 'Lines', exact: true }).click()
      await observer.getByRole('radio', { name: 'Lines', exact: true }).waitFor()
      await observer.waitForFunction(() => document.querySelector('[role="radio"][aria-checked="true"]')
        ?.textContent?.includes('Lines'))
      state.content = applyPackageDelta(state.content, { revision: state.page.revision, operations: [{
        type: 'edit_file', path: 'content/components/footer.yaml', find: 'Shared footer', replace: 'Changed on another device',
      }] })
      state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
      await publishPackage(state)
      await Promise.all([expectText(page, 'Changed on another device'), expectText(observer, 'Changed on another device')])
      const peer = frame({ clientId: crypto.randomUUID(), person: people[0], resourceId: documentId, mode: 'editing' })
      peer.location.surface = 'wireframe'; peer.location.anchor = { kind: 'file', path: 'content/pages/home.yaml' }
      await feed(page, [['collab.presence', peer]])
      const presenceTile = page.locator('[data-testid="collab-presence-tile"]:visible')
      await presenceTile.waitFor()
      assert.match(await presenceTile.getAttribute('aria-label'),
        /Dana Rivera.*content\/pages\/home.yaml/)
      await capture('lines-presence')
      peer.location.anchor = { kind: 'file', path: 'content/components/footer.yaml' }
      await feed(page, [['collab.presence', peer]])
      await presenceTile.click()
      if (width < 1024) await page.getByRole('button', { name: 'Go to Dana Rivera', exact: true }).click()
      await page.waitForURL(url => url.searchParams.get('wfFile') === 'content/components/footer.yaml')
      await expectText(page, 'Changed on another device')
      await selectFile('content/pages/about.yaml')
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()
      peer.location.anchor = { kind: 'file', path: 'content/pages/home.yaml' }
      await feed(page, [['collab.presence', peer]])
      state.conflictNext = true
      await page.getByRole('radio', { name: 'Cards', exact: true }).click()
      await page.getByRole('alert').getByText('The action failed. Try again.').waitFor()
      await page.getByRole('radio', { name: 'Cards', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('[role="radio"][aria-checked="true"]')
        ?.textContent?.includes('Cards'))
      await dropLanes(page, { down: true })
      state.content.files['content/components/footer.yaml'] = state.content.files['content/components/footer.yaml']
        .replace('Changed on another device', 'Recovered after reconnect')
      state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
      await page.evaluate(() => { window.__collab.down = false })
      await expectText(page, 'Recovered after reconnect')
      await openFiles()
      assert.equal(await page.locator('[data-wireframe-folder]').count(), 0)
      assert.deepEqual(await page.locator('[data-wireframe-file]:visible').evaluateAll(rows =>
        rows.map(row => row.getAttribute('data-wireframe-file')).sort()),
      ['content/pages/about.yaml', 'content/pages/home.yaml'])
      if (width < 1024) await page.getByRole('dialog', { name: 'Files', exact: true })
        .getByRole('button', { name: 'Back to wireframe', exact: true }).click()
      await selectFile('content/pages/about.yaml')
      await openChat()
      const drawer = page.locator('[data-testid="workspace-drawer"]:visible')
      await drawer.getByText('Your chat is private.', { exact: false }).waitFor()
      await drawer.getByRole('button', { name: 'Send message', exact: true }).waitFor()
      await capture('private-chat')
      assert.equal(await drawer.getByRole('button', { name: 'Attach files', exact: true }).count(), 0)
      assert.equal(await drawer.getByRole('tab').count(), 0)
      await drawer.getByRole('textbox').fill('Change the shared footer')
      const sent = page.waitForResponse(response => response.url().endsWith('/messages')
        && response.request().method() === 'POST')
      await drawer.getByRole('button', { name: 'Send message', exact: true }).click()
      await sent
      assert.deepEqual(state.posts.at(-1).wireframeContext,
        { pageId: documentId, path: 'content/pages/about.yaml', shareEdits: true })
      await page.reload()
      await expectText(page, 'Recovered after reconnect')
      await openChat()
      await page.locator('[data-testid="workspace-drawer"]:visible').getByText('Change the shared footer',
        { exact: true }).waitFor()

      if (width >= 1024) {
        const columns = new URL(page.url()); columns.searchParams.set('view', 'columns')
        columns.searchParams.set('wfFile', 'content/pages/home.yaml')
        await page.goto(columns.href)
        await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
        await capture('columns')
        await selectFile('content/pages/home.yaml')
        await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(securityErrors, [])
      results.push({ width, navigation: true, sharedStyle: true, sharedComponent: true,
        conflictRecovery: true, reconnect: true, privateChat: true, fileMenu: true,
        pageOnlyMenu: true, presenceJump: true, reloadAndBack: true, errors })
    } catch (error) {
      await capture('failure').catch(() => {})
      await writeFile(resolve(output, `failure-${width}.json`), JSON.stringify({
        error: String(error), errors, securityErrors, consoleErrors, url: page.url(),
        body: await page.locator('body').innerText().catch(() => ''),
        observer: { url: observer.url(), body: await observer.locator('body').innerText().catch(() => '') },
        frames: await Promise.all(page.frames().filter(frame => frame !== page.mainFrame())
          .map(async frame => ({ url: frame.url(), html: (await frame.content().catch(() => '')).slice(-20000) }))),
        server: server.output().slice(-8000),
      }, null, 2))
      throw error
    } finally { await context.close(); await observerContext.close() }
  }
  results.push(...await verifyWireframeMenuScopes({ browser, output, baseline }))
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results))
} catch (error) {
  await writeFile(resolve(output, 'browser-failure.json'), JSON.stringify({ error: String(error),
    server: server.output().slice(-12000) }, null, 2))
  throw error
} finally { await browser.close(); await stopProcess(server) }

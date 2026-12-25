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
    // The designer's chat stands beside the page where there is room, and takes turns with it on a phone.
    const chat = page.locator('.html-studio-chat')
    const openChat = async () => {
      const toggle = page.getByTestId('wireframe-chat-toggle')
      if (!await chat.isVisible()) {
        await toggle.waitFor()
        if (await toggle.getAttribute('aria-pressed') === 'false') await toggle.click()
      }
      await chat.getByRole('textbox').waitFor()
    }
    const closeChat = async () => {
      if (width < 1024) await chat.getByRole('button', { name: 'Back to page', exact: true }).click()
    }
    const showPackage = async content => {
      state.content = content
      state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
      await publishPackage(state)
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
      const linked = state.content
      if (baseline) {
        const dialog = page.getByTestId('wireframe-create-dialog')
        await dialog.getByRole('textbox').fill('Website')
        await dialog.getByRole('button', { name: 'Create', exact: true }).click()
        await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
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
        const peer = frame({ clientId: crypto.randomUUID(), person: people[0], resourceId: documentId,
          mode: 'editing' })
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
      // A wireframe starts from what it is for, or empty with ideas to start from.
      const dialog = page.getByTestId('design-create-dialog')
      const brief = 'A website for a bakery: a menu page and a page to order from'
      const [what, name] = await dialog.getByRole('textbox').all()
      await capture('new')
      await name.fill('Website')
      if (width < 1024) {
        await what.fill(brief)
        await dialog.getByRole('button', { name: 'Design it', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
        assert.equal(state.posts.length, 1)
        assert.equal(state.posts[0].content, brief)
        assert.deepEqual(state.posts[0].wireframeContext, { pageId: documentId, shareEdits: true })
        // The page comes first, and says that it is being thought about. The brief is in the chat.
        await page.getByTestId('html-blank').getByText('Thinking about your page', { exact: true }).waitFor()
        await openChat()
        await chat.getByText(brief, { exact: true }).waitFor()
      } else {
        await dialog.getByRole('button', { name: 'Start empty', exact: true }).click()
        await chat.getByText('Your chat is private.', { exact: false }).waitFor()
        await page.getByTestId('html-blank').getByText('Nothing on this page yet', { exact: true }).waitFor()
        assert.equal(state.posts.length, 0)
      }
      await capture('blank')
      state.posts.length = 0
      state.pages.push(page)
      await showPackage(linked)
      if (width < 1024 && await chat.isVisible()) await closeChat()
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      assert.equal(await page.getByTestId('html-blank').count(), 0)
      state.pages.pop()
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
      // A press can land on the drawing the page is just replacing.
      for (let press = 0; press < 5 && await stockLink.count(); press += 1) {
        await stockLink.click({ timeout: 2_000 }).catch(() => undefined)
        await stockLink.waitFor({ state: 'detached', timeout: 3_000 }).catch(() => undefined)
      }
      assert.equal(await stockLink.count(), 0)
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
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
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
        type: 'edit_file', path: 'content/components/footer.yaml', find: 'Shared footer',
        replace: 'Changed on another device',
      }] })
      state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
      await publishPackage(state)
      await Promise.all([page, observer].map(tab => expectText(tab, 'Changed on another device')))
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
      await chat.getByRole('button', { name: 'Send message', exact: true }).waitFor()
      await capture('private-chat')
      assert.equal(await chat.getByRole('button', { name: 'Attach files', exact: true }).count(), 0)
      assert.equal(await chat.getByRole('tab').count(), 0)
      const send = async words => {
        await chat.getByRole('textbox').fill(words)
        const sent = page.waitForResponse(response => response.url().endsWith('/messages')
          && response.request().method() === 'POST')
        await chat.getByRole('button', { name: 'Send message', exact: true }).click()
        await sent
        // The box empties once the page has read the answer; a reload before that asks to send it again.
        await page.waitForFunction(() => !document.querySelector('.html-studio-chat [role=textbox]')?.textContent)
        return state.posts.at(-1).wireframeContext
      }
      assert.deepEqual(await send('Change the shared footer'),
        { pageId: documentId, path: 'content/pages/about.yaml', shareEdits: true })
      await page.reload()
      await openChat()
      await chat.getByTestId('channel-content-scroll').getByText('Change the shared footer', { exact: true }).waitFor()
      await closeChat()
      await expectText(page, 'Recovered after reconnect')

      // Pressing a part of the page puts it into the next message, and the message says so afterwards.
      const still = page.frameLocator('[data-testid="wireframe-drawing"]')
      await page.getByTestId('wireframe-point').click()
      await still.getByText('Recovered after reconnect', { exact: true }).click()
      await chat.getByTestId('design-subject').waitFor()
      await capture('pointing')
      const { target, ...context } = await send('Make this larger')
      assert.deepEqual(context, { pageId: documentId, path: 'content/pages/about.yaml', shareEdits: true })
      assert.match(target.label, /Recovered after reconnect/)
      assert.match(target.html, /footer/)
      await chat.getByTestId('design-subject-note').getByText(target.label, { exact: true }).waitFor()
      assert.equal(await chat.getByTestId('design-subject').count(), 0)

      // A page is watched while it is written, and goes back to what is saved when the writing comes to nothing.
      const about = state.content.files['content/pages/about.yaml']
      const written = about.replace('"About"', '"About, being written"')
      assert.notEqual(written, about)
      const draft = { pageId: documentId, draftId: crypto.randomUUID() }
      await feed(page, [['page.draft', { ...draft, type: 'start', mode: 'rewrite' }], ['page.draft', { ...draft,
        type: 'splice', seq: 1, path: 'content/pages/about.yaml', at: 0, remove: 0, insert: written }]])
      await still.getByRole('heading', { name: 'About, being written', exact: true }).waitFor()
      await chat.or(page.getByTestId('wireframe-bench')).first().waitFor()
      if (width < 1024) assert.equal(await chat.isVisible(), false, 'the page comes forward while it is written')
      await capture('being-written')
      await feed(page, [['page.draft', { ...draft, type: 'end', saved: null }]])
      await page.getByTestId('wireframe-drawing').waitFor({ state: 'detached' })
      await preview(page).getByRole('heading', { name: 'About', exact: true }).waitFor()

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
        conflictRecovery: true, reconnect: true, privateChat: true, pointAndAsk: true, liveDraft: true, fileMenu: true,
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

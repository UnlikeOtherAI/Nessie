import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { applyPackageDelta } from '@nessie/schemas'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { feed, dropLanes, people, frame } from '../collab-presence/fixture.mjs'
import { verifyWireframeMenuScopes } from './file-menu-scopes.mjs'
import { createWireframeFixture, installWireframeFixture, publishPackage, documentId, spaceId } from './fixture.mjs'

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
      await page.getByRole('button', { name: /New document/ }).first().waitFor()
      // Vite's startup preamble is inline; enforce the hosted script policy
      // after startup, before creating the iframe and loading its runtime.
      await page.evaluate(() => {
        const policy = document.createElement('meta')
        policy.httpEquiv = 'Content-Security-Policy'; policy.content = "script-src 'self'"
        document.head.append(policy)
      })
      await page.getByRole('button', { name: 'New wireframe', exact: true }).first().click()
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
      await selectFile('content/components/footer.yaml')
      await expectText(page, 'Recovered after reconnect')
      await capture('component')
      await openChat()
      const componentChat = page.locator('[data-testid="workspace-drawer"]:visible')
      await componentChat.getByRole('textbox').fill('Change this reusable component')
      const componentSent = page.waitForResponse(response => response.url().endsWith('/messages')
        && response.request().method() === 'POST')
      await componentChat.getByRole('button', { name: 'Send message', exact: true }).click()
      await componentSent
      assert.deepEqual(state.posts.at(-1).wireframeContext,
        { pageId: documentId, path: 'content/components/footer.yaml', shareEdits: true })
      await componentChat.getByRole('button', { name: 'Back to wireframe', exact: true }).click()
      // Both case-sensitive logical folders remain reachable; preview aliases
      // must not collide with an existing dotted component id.
      const index = JSON.parse(state.content.files['content/components.yaml'])
      index.components['nessie_preview.leaf'] = { root: { id: 'existing', component: 'text', props: { text: 'Existing definition' } } }
      state.content.files['content/components.yaml'] = JSON.stringify(index)
      state.content.files['content/Components/extra.yaml'] = JSON.stringify({ documentType: 'components', id: 'extra',
        components: { leaf: { root: { id: 'extra_text', component: 'text', props: { text: 'Extra component' } } } } })
      state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
      await publishPackage(state)
      await openFiles()
      await page.locator('[data-wireframe-folder="content/components"]:visible').waitFor()
      await page.locator('[data-wireframe-folder="content/Components"]:visible').waitFor()
      if (width < 1024) await page.getByRole('dialog', { name: 'Files', exact: true })
        .getByRole('button', { name: 'Back to wireframe', exact: true }).click()
      await selectFile('content/Components/extra.yaml')
      await expectText(page, 'Extra component')
      // A remote deletion of the selected file returns to the default page.
      delete state.content.files['content/Components/extra.yaml']
      state.page.latestVersion.body = JSON.stringify(state.content); state.page.revision++
      await publishPackage(state)
      await page.waitForURL(url => url.searchParams.get('wfFile') === 'content/pages/home.yaml')
      await preview(page).getByRole('heading', { name: 'Home', exact: true }).waitFor()
      await selectFile('content/templates.yaml')
      await page.getByTestId('wireframe-source').getByText('templates', { exact: false }).waitFor()
      await capture('source')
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
        componentPreview: true, presenceJump: true, reloadAndBack: true, errors })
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

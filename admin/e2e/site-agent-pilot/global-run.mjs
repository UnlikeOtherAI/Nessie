import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'
import { verifyExternalFrame } from './external-frame.mjs'
import { verifyRailReload } from './reload-frame.mjs'
import { inspectedControl, inspectionFillAnswers } from './observation-turn.mjs'
import { verifyContentQueryObservation, verifyHelpObservation } from './help-observation.mjs'
import { verifySiteAgentNavigation } from './navigation-flow.mjs'
import { verifyChatPresentation } from './chat-presentation.mjs'
import { verifyWorkbookFlow } from './workbook-flow.mjs'
import { verifyNewsletterFlow } from './newsletter-flow.mjs'
import { verifyMessageActionsFlow } from './message-actions-flow.mjs'
import { verifyScreenshotStopCancellation } from './screenshot-stop-flow.mjs'

const directory = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
if (!directory) throw new Error('Set SITE_AGENT_PILOT_EVIDENCE_DIR outside the worktree.')
const relativePath = relative(REPO_ROOT, resolve(directory))
if (!relativePath || (!relativePath.startsWith('..') && !isAbsolute(relativePath))) throw new Error('Unsafe evidence path')
await mkdir(directory, { recursive: true })
const publicId = '78000000-0000-4000-8000-000000000011'
const admin = await startSiteAgentFixture()
let browser
let activePage
const errors = []
const observedPages = new Set()
const until = async (read, message) => {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(message)
}
const startStructuralMutationTrace = (page) => page.evaluate(() => {
  const nodeSummary = (node) => {
    const element = node instanceof Element ? node : node.parentElement
    return element ? { tag: element.tagName.toLowerCase(), id: element.id || undefined,
      className: typeof element.className === 'string' ? element.className.slice(0, 100) : undefined } : { tag: '#text' }
  }
  const assistantExcluded = (record) => {
    const target = record.target instanceof Element ? record.target : record.target.parentElement
    if (target?.closest('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')) return true
    const slot = target?.closest('.admin-overlay-slot')
    if (slot?.querySelector('[data-nessie-assistant-panel]')) return true
    const changed = [...record.addedNodes, ...record.removedNodes]
    return record.type === 'childList' && changed.length > 0 && changed.every((node) => node instanceof Element
      && (node.matches('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')
        || node.querySelector('[data-nessie-assistant-panel]')))
  }
  const records = []
  const observer = new MutationObserver((batch) => {
    for (const record of batch) {
      if (records.length >= 200) break
      records.push({ type: record.type, target: nodeSummary(record.target), attribute: record.attributeName || undefined,
        assistantExcluded: assistantExcluded(record), added: [...record.addedNodes].slice(0, 5).map(nodeSummary),
        removed: [...record.removedNodes].slice(0, 5).map(nodeSummary) })
    }
  })
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
  window.__siteAgentStructuralMutationTrace = { records, observer }
})
const stopStructuralMutationTrace = (page) => page.evaluate(async () => {
  const trace = window.__siteAgentStructuralMutationTrace
  if (!trace) return []
  await new Promise((resolve) => setTimeout(resolve, 0))
  trace.observer.takeRecords().forEach((record) => {
    if (trace.records.length >= 200) return
    const nodeSummary = (node) => {
      const element = node instanceof Element ? node : node.parentElement
      return element ? { tag: element.tagName.toLowerCase(), id: element.id || undefined,
        className: typeof element.className === 'string' ? element.className.slice(0, 100) : undefined } : { tag: '#text' }
    }
    const target = record.target instanceof Element ? record.target : record.target.parentElement
    const slot = target?.closest('.admin-overlay-slot')
    const changed = [...record.addedNodes, ...record.removedNodes]
    const assistantExcluded = Boolean(target?.closest('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')
      || slot?.querySelector('[data-nessie-assistant-panel]')
      || (record.type === 'childList' && changed.length > 0 && changed.every((node) => node instanceof Element
        && (node.matches('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')
          || node.querySelector('[data-nessie-assistant-panel]')))))
    trace.records.push({ type: record.type, target: nodeSummary(record.target), attribute: record.attributeName || undefined,
      assistantExcluded, added: [...record.addedNodes].slice(0, 5).map(nodeSummary),
      removed: [...record.removedNodes].slice(0, 5).map(nodeSummary) })
  })
  trace.observer.disconnect()
  delete window.__siteAgentStructuralMutationTrace
  return trace.records
})
try {
  const health = await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/global.html`)
  assert.equal(health.status, 200)
  const globalDocument = await health.text()
  assert.ok(globalDocument.includes('type="module"'))
  const documentWindowHealth = await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/document-window.html`)
  assert.equal(documentWindowHealth.status, 200)
  const documentWindowDocument = await documentWindowHealth.text()
  // Reuse the actual production HTML/module transform for these source entries.
  const entry = await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/frame.html`)
  assert.equal(entry.status, 200)
  const frameDocument = await entry.text()
  assert.ok(frameDocument.includes('/assets/') && !frameDocument.includes('/@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    context.on('page', (target) => {
      observedPages.add(target)
      target.on('pageerror', (error) => errors.push(`${target.url()}: ${error.message}`))
      target.on('console', (message) => { if (message.type() === 'error') errors.push(`${target.url()}: ${message.text()}`) })
      target.on('request', (request) => {
        if (new URL(request.url()).pathname === '/@vite/client') errors.push('Unexpected fixture HMR client request')
      })
    })
    await context.addInitScript(() => {
      Element.prototype.moveBefore = undefined
      if (window.parent !== window) Object.defineProperty(window, 'localStorage', {
        get: () => { throw new DOMException('Blocked frame storage', 'SecurityError') },
      })
    })
    let teamId = '78000000-0000-4000-8000-000000000003'
    let signedIn = width !== 390
    let redeemed = 0
    let releasePending
    const queue = []
    const requests = []
    const saves = []
    for (const path of ['/admin/site-agents', '/projects', '/channels/new']) {
      await context.route(`${ADMIN_URL}${path}**`, (route) => route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: globalDocument }) : route.fallback())
    }
    const documentSpaceId = '78000000-0000-4000-8000-000000000031'
    const documentPageId = '78000000-0000-4000-8000-000000000032'
    await context.route(`${ADMIN_URL}/documents/${documentSpaceId}/${documentPageId}**`, (route) =>
      route.request().resourceType() === 'document'
        ? route.fulfill({ contentType: 'text/html', body: documentWindowDocument }) : route.fallback())
    await context.route('**/api/auth/providers', (route) => route.fulfill({ json: { data: [
      { providerId: 'uoa', type: 'uoa', enabled: true, autoRedirect: false, label: 'UnlikeOtherAI' },
    ] } }))
    await context.route('**/__site-agent-fixture/auth', (route) => route.fulfill({ json: { teamId, signedIn } }))
    await context.route('**/api/auth/debug-login/*', (route) => {
      if (route.request().url().endsWith('/issue')) {
        assert.equal(route.request().headers().authorization, 'Bearer fixture-grant-source-token')
        return route.fulfill({ json: { data: { url: ADMIN_URL, token: 'a'.repeat(43) } } })
      }
      assert.equal(route.request().postDataJSON().token, 'a'.repeat(43))
      redeemed += 1
      signedIn = true
      return route.fulfill({ json: { data: { token: 'fixture-redeemed-token' } } })
    })
    await context.route('**/site-agent/embed/*', (route) => route.fulfill({ contentType: 'text/html', body: frameDocument }))
    await context.route('**/site-agent/sign-in/*', (route) => route.fulfill({ contentType: 'text/html', body: frameDocument }))
    await context.route('**/api/site-agent/**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const config = { installationPublicId: publicId, hostOrigin: ADMIN_URL, frameOrigin: ADMIN_URL,
        framePath: `/site-agent/embed/${publicId}` }
      const reply = (data) => route.fulfill({ json: { data } })
      if (url.pathname.endsWith('/bootstrap')) return reply(config)
      if (url.pathname.endsWith('/config')) return reply({ ...config, enabled: true, canTeach: true })
      const input = request.postDataJSON()
      if (url.pathname.endsWith('/page')) return reply({ pageEpoch: input.pageEpoch })
      if (url.pathname.endsWith('/procedures')) { saves.push(input); return reply({ status: 'saved' }) }
      if (!url.pathname.endsWith('/chat')) throw new Error(`Unexpected fixture endpoint ${url.pathname}`)
      assert.equal(request.headers()['x-nessie-site-origin'], ADMIN_URL)
      requests.push(input)
      input.fixtureAuthorization = request.headers().authorization
      const planned = queue.shift() ?? { reply: 'Ready.' }
      const next = typeof planned === 'function' ? await planned(input) : planned
      if (next.target) {
        const inventory = JSON.parse(input.page.text.split('\n\nPage:\n')[0].slice('Controls:\n'.length))
        const target = inventory.controls.find((control) => control.name === next.target)
        assert.ok(target, `Missing iframe tool target ${next.target}`)
        next.action = { name: 'page_click', arguments: { ref: target.ref } }
        delete next.target
      }
      if (next.defer) {
        delete next.defer
        await new Promise((resolve) => { releasePending = resolve })
      }
      return reply({ pageEpoch: input.page.epoch, pageInstanceId: input.page.instanceId,
        observationId: crypto.randomUUID(), canTeach: true, ...next }).catch(() => undefined)
    })
    const page = await context.newPage()
    activePage = page
    const login = await context.newPage()
    activePage = login
    await login.goto(`${ADMIN_URL}/site-agent/sign-in/${publicId}?attempt=${crypto.randomUUID()}&fixtureLogin=1`)
    await login.getByRole('heading', { name: 'Connect Nessie chat', exact: true }).waitFor()
    await login.close()
    activePage = page
    const response = await page.goto(`${ADMIN_URL}/admin/site-agents`)
    assert.equal(response.status(), 200)
    await page.getByRole('heading', { name: 'Site agents', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
    await page.getByRole('tab', { name: 'Chat', exact: true }).click()
    await page.waitForFunction(() => [...document.querySelectorAll('[data-nessie-embed-host]')].length === 1)
    const frameForPage = (target) => until(() => target.frames().find((frame) => frame.url().includes('/site-agent/embed/')),
      'Protected Chat frame did not load')
    let frame = await frameForPage(page)
    assert.equal(await frame.evaluate(() => window.frameElement !== null
      && 'host' in window.frameElement.getRootNode()), true)
    assert.equal(await frame.evaluate(() => window.frameElement?.getRootNode() instanceof ShadowRoot), false,
      'This fixture must exercise the parent ShadowRoot from a distinct iframe DOM realm')
    if (!signedIn) {
      await frame.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
      const popupPromise = page.waitForEvent('popup')
      await frame.getByRole('button', { name: 'Sign in', exact: true }).click()
      const popup = await popupPromise
      await popup.getByRole('heading', { name: 'Connect Nessie chat', exact: true }).waitFor()
      const attempt = new URL(popup.url()).searchParams.get('attempt')
      const frameElement = await frame.evaluateHandle(() => window.frameElement)
      await page.evaluate(({ element, attempt, publicId }) => {
        element.contentWindow.postMessage({ protocol: 'nessie.site-agent.auth.v1', type: 'login-code',
          installationId: publicId, attempt, code: 'a'.repeat(43) }, location.origin)
      }, { element: frameElement, attempt, publicId })
      await frameElement.dispose()
      assert.equal(redeemed, 0, 'A correct nonce from the host window must not redeem a grant')
      await popup.getByRole('button', { name: 'Continue', exact: true }).click()
      await until(() => redeemed === 1, 'The exact popup did not redeem its one-use grant')
    }
    await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    frame = await verifyRailReload({ page, width, directory, frameForPage })
    let frameId = await frame.evaluate(() => window.__frameFixtureId)
    const send = async (message, answers) => {
      queue.push(...answers)
      await frame.getByRole('textbox', { name: 'Message', exact: true }).fill(message)
      await frame.getByRole('button', { name: 'Send', exact: true }).click()
    }
    const finishObservedTurn = async (reply, first, expectedRounds) => {
      await frame.getByText(reply, { exact: true }).waitFor({ state: 'attached' })
      if (!await frame.getByRole('textbox', { name: 'Message', exact: true }).isVisible()) {
        await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
        await page.getByRole('tab', { name: 'Chat', exact: true }).click()
      }
      await frame.getByRole('button', { name: 'Send', exact: true }).waitFor()
      assert.equal(await frame.getByRole('alert').count(), 0)
      assert.equal(requests.length - first, expectedRounds, 'The inspected action must finish before the eight-round limit')
    }
    await verifyChatPresentation({ page, frame, width, directory, send, requests, queue,
      waitForPending: () => until(() => releasePending, 'The chat presentation model request did not start'),
      release: async () => {
      await until(() => releasePending, 'The chat presentation model request did not start')
      releasePending()
      releasePending = undefined
    } })
    let first = requests.length
    let observedFillOutcome
    await send('Inspect the page, then fill the draft.', inspectionFillAnswers({ target: 'Draft name',
      value: 'Observed draft', reply: 'The inspected draft is filled.',
      beforeFill: width === 390 ? () => startStructuralMutationTrace(page) : undefined,
      onOutcome: (outcome) => { observedFillOutcome = outcome },
      expectedStatus: width === 390 ? 'failed' : 'dispatched' }))
    await until(() => observedFillOutcome, 'The observed fill did not return an outcome')
    const closeMutationTrace = width === 390 ? await stopStructuralMutationTrace(page) : undefined
    assert.equal(observedFillOutcome?.status, 'dispatched', JSON.stringify({ observedFillOutcome, closeMutationTrace }))
    await finishObservedTurn('The inspected draft is filled.', first, 3)
    assert.equal(await page.getByRole('textbox', { name: 'Draft name', exact: true }).inputValue(), 'Observed draft')
    assert.equal(await page.getByTestId('global-draft').innerText(), 'Observed draft',
      'The visible field must update through its real React onChange handler')
    first = requests.length
    await send('Show me a screenshot of this page.', [
      { reply: '', action: { name: 'page_screenshot', arguments: {} } },
      (input) => {
        assert.equal(input.result?.name, 'page_screenshot')
        assert.equal(input.result.status, 'observed')
        assert.deepEqual(Object.keys(input.result.value).sort(),
          ['height', 'mime', 'pixelsAvailableToAssistant', 'shownInChat', 'width'])
        assert.equal(input.result.value.pixelsAvailableToAssistant, false)
        assert.equal(JSON.stringify(input).includes('data:image/jpeg'), false,
          'the model request must not contain screenshot bytes')
        return { reply: 'The screenshot preview is attached.',
          procedureCandidate: 'The screenshot preview is local to the current chat.' }
      },
    ])
    await finishObservedTurn('The screenshot preview is attached.', first, 2)
    const preview = frame.getByTestId('site-agent-screenshot').locator('img')
    await preview.waitFor({ state: 'visible' })
    const screenshotUrl = await preview.getAttribute('src')
    assert.ok(screenshotUrl?.startsWith('data:image/jpeg;base64,'))
    await writeFile(resolve(directory, `global-capture-${width}.jpg`),
      Buffer.from(screenshotUrl.slice('data:image/jpeg;base64,'.length), 'base64'))
    await page.screenshot({ path: resolve(directory, `global-screenshot-preview-${width}.png`),
      animations: 'disabled' })
    const decorativeHelpIcon = page.getByRole('button', { name: 'Help and chat', exact: true })
      .locator('svg[data-icon="circleHelp"][aria-hidden="true"]')
    const iconBounds = await decorativeHelpIcon.boundingBox()
    assert.ok(iconBounds, 'the known decorative Help icon is visible on the underlying page')
    const iconInk = await frame.evaluate(async ({ src, bounds }) => {
      const image = new Image(); image.src = src; await image.decode()
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0)
      const left = Math.max(0, Math.floor(bounds.x)); const top = Math.max(0, Math.floor(bounds.y))
      const right = Math.min(image.width, Math.ceil(bounds.x + bounds.width))
      const bottom = Math.min(image.height, Math.ceil(bounds.y + bounds.height))
      const pixels = context.getImageData(left, top, right - left, bottom - top).data
      let darkPixels = 0
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index] < 120 && pixels[index + 1] < 120 && pixels[index + 2] < 120) darkPixels += 1
      }
      return darkPixels
    }, { src: screenshotUrl, bounds: iconBounds })
    assert.ok(iconInk > 5, 'the returned JPEG includes the visible decorative Help icon pixels')
    await frame.getByRole('button', { name: 'Save procedure', exact: true }).click()
    await frame.getByText('Procedure saved.', { exact: true }).waitFor()
    const screenshotReview = saves.at(-1)
    assert.equal(screenshotReview.context.result.name, 'page_screenshot')
    assert.deepEqual(Object.keys(screenshotReview.context.result.value).sort(),
      ['height', 'mime', 'pixelsAvailableToAssistant', 'shownInChat', 'width'])
    assert.equal(JSON.stringify(screenshotReview).includes('data:image/jpeg'), false,
      'reviewed procedure context must not contain screenshot bytes')
    if (width === 1280) await verifyScreenshotStopCancellation({ frame, send, requests, queue })
    first = requests.length
    await send('Use the inspected draft after it changes.', inspectionFillAnswers({ target: 'Draft name',
      value: 'Must not be filled', reply: 'The changed control was refused.', expectedStatus: 'failed',
      beforeFill: async () => {
        await page.getByRole('textbox', { name: 'Draft name', exact: true })
          .evaluate((field) => field.setAttribute('data-revision', 'changed-after-inspection'))
      } }))
    await finishObservedTurn('The changed control was refused.', first, 3)
    assert.equal(await frame.getByTestId('site-agent-screenshot').count(), 0,
      'a new user request clears the ephemeral screenshot preview')
    assert.equal(await page.getByTestId('global-draft').innerText(), 'Observed draft')
    first = requests.length
    await send('Try an unobserved control.', [
      { reply: '', action: { name: 'page_fill', arguments: { fields: [{ ref: 'r-unobserved', value: 'Must not be filled' }] } } },
      (input) => { assert.equal(input.result?.status, 'failed'); return { reply: 'The unobserved control was refused.' } },
    ])
    await finishObservedTurn('The unobserved control was refused.', first, 2)
    assert.equal(await page.getByTestId('global-draft').innerText(), 'Observed draft')
    await page.screenshot({ path: resolve(directory, `global-observed-fill-${width}.png`), animations: 'disabled' })
    await send('Remember how to install this agent.', [{ reply: 'Copy the installation script.',
      procedureCandidate: 'On Site agents, copy the installation script to the registered site.' }])
    await frame.getByRole('button', { name: 'Save procedure', exact: true }).click()
    await frame.getByText('Procedure saved.', { exact: true }).waitFor()
    assert.equal(saves.length, 2)
    const procedureSave = saves.at(-1)
    assert.deepEqual(procedureSave.context, {
      messages: requests.at(-1).messages, result: requests.at(-1).result ?? null,
    })
    assert.equal(procedureSave.context.messages.at(-1).content.includes('Copy the installation script.'), false)
    assert.ok(!procedureSave.page.text.includes('Remember how to install'))
    if (width === 390) {
      await page.getByRole('tab', { name: 'Chat', exact: true }).focus()
      await page.keyboard.press('Tab')
      await until(() => frame.evaluate(() => document.hasFocus()), 'Tab did not enter protected Chat')
      await page.getByRole('button', { name: 'Hide help', exact: true }).focus()
      await page.keyboard.press('Shift+Tab')
      await until(() => frame.evaluate(() => document.hasFocus()), 'Shift+Tab did not wrap into protected Chat')
      for (let step = 0; step < 12; step += 1) {
        await page.keyboard.press('Tab')
        assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), true,
          'Tab escaped the drawer through the child frame')
      }
    }
    await page.screenshot({ path: resolve(directory, `global-chat-${width}.png`), animations: 'disabled' })
    await verifyHelpObservation({ page, frame, send, requests, until, directory, width })
    await verifyContentQueryObservation({ page, frame, send, requests })
    assert.equal(await frame.evaluate(() => window.__frameFixtureId), frameId)
    first = requests.length
    await send('Take me to projects.', [
      { reply: 'An old-page fact that must not enter the next page context.', action: { name: 'page_inspect', arguments: {} } },
      (input) => ({ reply: '', action: { name: 'page_click', arguments: { ref: inspectedControl(input, 'Open projects') } } }),
      (input) => {
        assert.equal(input.result, undefined, 'Navigation must discard the previous page observation and action result')
        return { reply: 'Projects is open.' }
      },
    ])
    await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
    await page.getByRole('tab', { name: 'Chat', exact: true }).click()
    await frame.getByText('Projects is open.', { exact: true }).waitFor()
    assert.equal(await frame.getByTestId('site-agent-screenshot').count(), 0,
      'navigation clears the screenshot preview')
    assert.equal(requests.length - first, 3)
    assert.equal(await frame.evaluate(() => window.__frameFixtureId), frameId)
    const current = requests.findLast((request) => request.page.routeTemplate === '/projects')
    assert.ok(current)
    assert.equal(current.messages.some((message) => message.content.includes('old-page fact')), false)
    assert.equal(current.messages[0].content, 'Take me to projects.')
    await page.getByRole('button', { name: 'Hide help', exact: true }).click()
    if (width === 390) assert.equal(await page.getByRole('button', { name: 'Help and chat', exact: true })
      .evaluate((button) => button === document.activeElement), true)
    await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
    await page.getByRole('tab', { name: 'Chat', exact: true }).click()
    assert.equal(await frame.evaluate(() => window.__frameFixtureId), frameId)
    if (width === 390) {
      await frame.getByRole('textbox', { name: 'Message', exact: true }).click()
      await page.keyboard.press('Escape')
      await page.getByRole('dialog', { name: 'Help and chat', exact: true }).waitFor({ state: 'hidden' })
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Help and chat')
      await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
      await page.getByRole('tab', { name: 'Chat', exact: true }).click()
      await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
      assert.equal(await frame.evaluate(() => window.__frameFixtureId), frameId)
    }
    await page.setViewportSize({ width: width === 390 ? 1280 : 390, height: 900 })
    await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    assert.equal(await frame.evaluate(() => window.__frameFixtureId), frameId)
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    frame = await verifyRailReload({ page, width, directory, frameForPage })
    frameId = await frame.evaluate(() => window.__frameFixtureId)
    const journeyPage = await context.newPage()
    try {
      await verifySiteAgentNavigation({ page: journeyPage, origin: ADMIN_URL,
        queue, requests, frameForPage, directory, width })
    } catch (error) {
      await journeyPage.screenshot({ path: resolve(directory, `navigation-failure-${width}.png`), animations: 'disabled' })
      throw error
    } finally { await journeyPage.close() }
    const composePage = await context.newPage()
    try {
      const composeResponse = await composePage.goto(`${ADMIN_URL}/channels/new`)
      assert.equal(composeResponse.status(), 200)
      await composePage.getByRole('heading', { name: 'New message', exact: true }).waitFor()
      const composeEditor = composePage.locator('form.admin-compose [contenteditable="true"]').last()
      await composeEditor.fill('Keep this draft while Help is open.')
      await composePage.getByRole('button', { name: 'Help and chat', exact: true }).click()
      const chatTab = composePage.getByRole('tab', { name: 'Chat', exact: true })
      await chatTab.click()
      const composeFrame = await frameForPage(composePage)
      await composeFrame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
      await until(() => composeEditor.innerText().then((value) => value.trim()
        === 'Keep this draft while Help is open.'), 'Help opening replaced the new-message draft')
      if (width === 1280) {
        assert.equal(await composeEditor.evaluate((element) => {
          element.focus()
          return document.activeElement === element
        }), true, 'The docked Help rail does not trap focus away from the composer')
        await chatTab.evaluate((element) => element.focus())
      } else {
        await composePage.getByRole('dialog', { name: 'Help and chat', exact: true }).waitFor()
      }
      await composePage.screenshot({ path: resolve(directory, `compose-help-${width}.png`), animations: 'disabled' })
      await composePage.getByRole('button', { name: 'Hide help', exact: true }).click()
      await composePage.getByRole('button', { name: 'Help and chat', exact: true }).waitFor({ state: 'visible' })
      if (width === 390) await composePage.getByRole('dialog', { name: 'Help and chat', exact: true })
        .waitFor({ state: 'hidden' })
      await until(() => composeEditor.innerText().then((value) => value.trim()
        === 'Keep this draft while Help is open.'), 'Closing Help lost the new-message draft')
      await composePage.getByRole('heading', { name: 'New message', exact: true }).waitFor()
    } catch (error) {
      await composePage.screenshot({
        path: resolve(directory, `compose-help-failure-${width}.png`), animations: 'disabled',
      })
      throw error
    } finally { await composePage.close() }
    const documentPage = await context.newPage()
    activePage = documentPage
    const documentResponse = await documentPage.goto(`${ADMIN_URL}/documents/${documentSpaceId}/${documentPageId}`)
    assert.equal(documentResponse.status(), 200)
    await documentPage.locator('.kb-document-title').filter({ hasText: 'Window document' }).waitFor()
    assert.equal(await documentPage.getByRole('navigation', { name: 'Primary navigation' }).count(), 0,
      'The standalone document window must not gain the admin sidebar')
    const showDocumentHelp = async () => {
      const direct = documentPage.getByRole('button', { name: 'Help and chat', exact: true }).filter({ visible: true })
      if (await direct.count()) await direct.first().click()
      else {
        await documentPage.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true }).first().click()
        await documentPage.getByRole('menuitem', { name: 'Help and chat', exact: true }).click()
      }
    }
    await showDocumentHelp()
    await documentPage.getByRole('tab', { name: 'Chat', exact: true }).click()
    await documentPage.waitForFunction(() => [...document.querySelectorAll('[data-nessie-embed-host]')].length === 1)
    const documentFrame = await frameForPage(documentPage)
    await documentFrame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    await documentPage.screenshot({ path: resolve(directory, `document-window-help-${width}.png`), animations: 'disabled' })
    await documentPage.getByRole('button', { name: 'Hide help', exact: true }).click()
    await documentPage.getByRole('button', { name: 'Edit document', exact: true }).click()
    await documentPage.getByRole('textbox', { name: 'Document title', exact: true }).waitFor()
    await showDocumentHelp()
    await documentPage.getByRole('tab', { name: 'Chat', exact: true }).waitFor()
    assert.equal(await documentFrame.getByRole('textbox', { name: 'Message', exact: true }).count(), 1,
      'The same authenticated Chat iframe remains available while editing')
    await documentPage.getByRole('button', { name: 'Hide help', exact: true }).click()
    await documentPage.getByRole('button', { name: 'Done', exact: true }).click()
    const historyButton = documentPage.getByRole('button', { name: 'Version history', exact: true }).filter({ visible: true })
    if (await historyButton.count()) await historyButton.first().click()
    else {
      await documentPage.getByRole('button', { name: 'More document actions', exact: true }).filter({ visible: true }).click()
      await documentPage.getByRole('menuitem', { name: 'History', exact: true }).click()
    }
    await documentPage.getByRole('dialog', { name: 'Version history', exact: true }).waitFor()
    const historyDialog = documentPage.getByRole('dialog', { name: 'Version history', exact: true })
    const historyHelp = historyDialog.getByRole('button', { name: 'Help and chat', exact: true })
    assert.equal(await historyHelp.count(), 1, 'Version history exposes its own reachable Help doorway')
    await historyHelp.click()
    await documentPage.getByRole('tab', { name: 'Chat', exact: true }).waitFor()
    assert.equal(await documentFrame.getByRole('textbox', { name: 'Message', exact: true }).count(), 1,
      'The same authenticated Chat iframe remains available over history')
    await documentPage.getByRole('button', { name: 'Hide help', exact: true }).click()
    await historyDialog.waitFor()
    await documentPage.screenshot({ path: resolve(directory, `document-window-${width}.png`), animations: 'disabled' })
    await documentPage.getByRole('button', { name: 'Close', exact: true }).first().click()
    await documentPage.evaluate(() => window.__documentWindowFixture.retireTeamContent())
    await documentPage.getByText('Loading…', { exact: true }).waitFor()
    assert.equal(await documentPage.getByRole('button', { name: 'Help and chat', exact: true }).count(), 0,
      'Retiring selected-team content removes its Help/Chat doorway')
    assert.equal(await documentPage.getByRole('heading', { name: 'Window document', exact: true }).count(), 0,
      'A retired selected team cannot leave its document body rendered')
    await documentPage.close()
    await send('This old team result must be retired.', [{ reply: 'Late old-team reply.', target: 'Press counter', defer: true }])
    await until(() => releasePending, 'The old-team model request did not start')
    teamId = '78000000-0000-4000-8000-000000000013'
    await page.evaluate((teamId) => window.__siteAgentGlobalFixture.switchTeam(teamId), teamId)
    releasePending()
    frame = await until(() => page.frames().find((candidate) => candidate !== frame
      && candidate.url().includes('/site-agent/embed/')), 'Team change did not create a fresh protected frame')
    await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    assert.notEqual(await frame.evaluate(() => window.__frameFixtureId), frameId)
    assert.equal(await frame.evaluate(() => window.__frameFixtureTeamId), teamId)
    assert.equal(await frame.getByRole('log').innerText(), '')
    assert.equal(await frame.getByTestId('site-agent-screenshot').count(), 0,
      'team retirement clears the screenshot preview')
    assert.equal(await page.getByTestId('global-counter').innerText(), '0')
    await send('Help my selected team.', [{ reply: 'The new team is ready.' }])
    await frame.getByText('The new team is ready.', { exact: true }).waitFor()
    assert.equal(requests.at(-1).fixtureAuthorization, `Bearer frame-fixture-${teamId}`)
    await context.close()
    activePage = null
  }
  for (const width of [1280, 390]) await verifyExternalFrame({
    browser, directory, frameDocument, origin: ADMIN_URL, publicId, width,
  })
  for (const width of [1280, 390]) await verifyWorkbookFlow({ browser, directory, width, origin: ADMIN_URL })
  for (const width of [1280, 390]) await verifyNewsletterFlow({ browser, directory, width, origin: ADMIN_URL })
  for (const width of [1280, 390]) await verifyMessageActionsFlow({ browser, directory, width, origin: ADMIN_URL })
  assert.deepEqual(errors, [])
  console.log(`Actual EmbedPage and shared-SDK rail passed with controlled upstream auth/model HTTP. Evidence: ${directory}`)
} catch (error) {
  if (activePage && !activePage.isClosed()) await activePage.screenshot({
    path: resolve(directory, 'global-failure.png'), animations: 'disabled',
  }).catch(() => undefined)
  for (const [index, target] of [...observedPages].filter((target) => !target.isClosed()).slice(-6).entries()) {
    const state = await target.locator('body').innerText({ timeout: 1000 }).catch(() => '(body unavailable)')
    console.error(`Open fixture page ${target.url()}: ${state.slice(0, 2000)}`)
    for (const frame of target.frames().filter((frame) => frame !== target.mainFrame()).slice(-4)) {
      const body = await frame.locator('body').innerText({ timeout: 1000 }).catch(() => '(frame body unavailable)')
      console.error(`Child fixture frame ${frame.url()}: ${body.slice(0, 2000)}`)
    }
    await target.screenshot({ path: resolve(directory, `global-failure-page-${index}.png`), animations: 'disabled' })
      .catch(() => undefined)
  }
  console.error(`Site agent frame failure. Browser: ${errors.slice(-12).join('\n')}\nVite: ${admin.output().slice(-6000)}`)
  throw error
} finally {
  await browser?.close()
  await admin.close()
}

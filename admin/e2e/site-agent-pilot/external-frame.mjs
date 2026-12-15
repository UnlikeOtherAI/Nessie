import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { inspectionFillAnswers } from './observation-turn.mjs'

/** Built one-tag host + actual protected EmbedPage; only upstream auth/model HTTP is controlled. */
export const verifyExternalFrame = async ({ browser, directory, frameDocument, origin, publicId, width,
  before = false, evidencePrefix }) => {
  const script = await readFile(resolve(REPO_ROOT, 'packages/site-agent-browser/dist/site-agent.js'))
  const host = origin.replace('127.0.0.1', 'localhost')
  assert.notEqual(host, origin)
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
  const errors = []
  context.on('page', (target) => {
    target.on('pageerror', (error) => errors.push(`${target.url()}: ${error.message}`))
    target.on('console', (message) => { if (message.type() === 'error' && message.text()
        !== 'Failed to load resource: the server responded with a status of 503 (Service Unavailable)') {
        errors.push(`${target.url()}: ${message.text()}`)
      } })
    target.on('request', (request) => {
      if (new URL(request.url()).pathname === '/@vite/client') errors.push('Unexpected fixture HMR client request')
    })
  })
  const requests = []
  const queue = []
  let signedIn = false
  let failIssue = true
  await context.addInitScript(() => {
    Element.prototype.moveBefore = undefined
    if (parent !== window) Object.defineProperty(window, 'localStorage', {
      get: () => { throw new DOMException('Blocked frame storage', 'SecurityError') },
    })
  })
  const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>External product</title>
    <script src="${origin}/api/site-agent/script.js" data-installation="${publicId}" defer></script></head>
    <body style="font:16px system-ui;padding:24px"><main id="page"><h1>External product</h1>
    <p>The agent can use only the controls visible on this page.</p>
    <a href="/not-allowed">Outside policy</a>
    <label>Draft name <input id="draft" aria-label="Draft name"></label>
    <button onclick="history.pushState({},'', '/projects/PRIVATE_RECORD_SENTINEL');
      document.getElementById('page').innerHTML='<h1>External projects</h1><p>Projects are open.</p>'">Open projects</button>
    </main></body></html>`
  await context.route(`${host}/**`, (route) => route.fulfill({ contentType: 'text/html', body: html }))
  await context.route('**/site-agent/embed/*', (route) => route.fulfill({ contentType: 'text/html', body: frameDocument }))
  await context.route('**/site-agent/sign-in/*', (route) => route.fulfill({ contentType: 'text/html', body: frameDocument }))
  await context.route('**/__site-agent-fixture/auth', (route) => route.fulfill({ json: {
    signedIn, teamId: '78000000-0000-4000-8000-000000000003',
  } }))
  await context.route('**/api/auth/site-agent/end', (route) => route.fulfill({ json: { data: { ended: true } } }))
  await context.route('**/api/auth/debug-login/*', (route) => {
    if (route.request().url().endsWith('/issue') && failIssue) {
      failIssue = false
      return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'safe' } } })
    }
    if (route.request().url().endsWith('/issue')) return route.fulfill({ json: { data: {
      url: origin, token: route.request().postDataJSON().siteAgent
        ? 'nessie-site-session-v1.external-fixture' : 'b'.repeat(43),
    } } })
    assert.ok(['b'.repeat(43), 'nessie-site-session-v1.external-fixture']
      .includes(route.request().postDataJSON().token))
    signedIn = true
    return route.fulfill({ json: { data: { token: 'fixture-external-redeemed-token', frameRefreshToken: 'f'.repeat(43) } } })
  })
  await context.route('**/api/site-agent/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith('/script.js')) return route.fulfill({ contentType: 'text/javascript', body: script })
    const config = { installationPublicId: publicId, hostOrigin: host, frameOrigin: origin,
      framePath: `/site-agent/embed/${publicId}` }
    const reply = (data) => route.fulfill({ headers: { 'access-control-allow-origin': host }, json: { data } })
    if (url.pathname.endsWith('/bootstrap')) {
      assert.equal(url.searchParams.get('origin'), host)
      assert.equal(request.headers().authorization, undefined)
      assert.equal(request.headers().cookie, undefined)
      return reply(config)
    }
    if (url.pathname.endsWith('/config')) return reply({ ...config, enabled: true, canTeach: false })
    const input = request.postDataJSON()
    if (url.pathname.endsWith('/page')) { assert.equal(input.routeTemplate, '/'); return reply({ pageEpoch: input.pageEpoch }) }
    assert.ok(url.pathname.endsWith('/chat'))
    assert.equal(request.headers()['x-nessie-site-origin'], host)
    assert.equal(input.page.routeTemplate, '/')
    assert.ok(!JSON.stringify(input).includes('PRIVATE_RECORD_SENTINEL'))
    requests.push(input)
    const planned = queue.shift() ?? { reply: 'Ready.' }
    const next = typeof planned === 'function' ? await planned(input) : planned
    if (next.target) {
      const inventory = JSON.parse(input.page.text.split('\n\nPage:\n')[0].slice('Controls:\n'.length))
      const target = inventory.controls.find((control) => control.name === next.target)
      assert.ok(target, `Missing external control ${next.target}`)
      next.action = next.value ? { name: 'page_fill', arguments: { fields: [{ ref: target.ref, value: next.value }] } }
        : { name: 'page_click', arguments: { ref: target.ref } }
      delete next.target
      delete next.value
    }
    return reply({ pageEpoch: input.page.epoch, pageInstanceId: input.page.instanceId,
      observationId: crypto.randomUUID(), canTeach: false, ...next })
  })
  const page = await context.newPage()
  const capture = (name, target = page) => target.screenshot({
    path: resolve(directory, `${evidencePrefix ?? 'external'}-${name}-${width}.png`), animations: 'disabled',
  })
  try {
    await page.goto(`${host}/external-product`)
    await page.waitForFunction(() => window.NessieSiteAgent)
    // Native keyboard enters the closed-shadow launcher; no module import or host backend.
    await page.locator('[data-nessie-embed-host]').focus()
    await page.keyboard.press('Enter')
    const deadline = Date.now() + 15_000
    let frame
    while (!frame && Date.now() < deadline) {
      frame = page.frames().find((candidate) => candidate.url().includes('/site-agent/embed/'))
      if (!frame) await page.waitForTimeout(50)
    }
    assert.ok(frame, 'The one-tag launcher did not open the actual protected frame')
    await frame.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
    await capture('sign-in')
    await frame.evaluate(() => { window.__fixtureOpen = window.open; window.open = () => null })
    await frame.getByRole('button', { name: 'Sign in', exact: true }).click()
    await frame.getByRole('alert').waitFor()
    await capture('popup-blocked')
    await frame.evaluate(() => { window.open = window.__fixtureOpen })
    const popupPromise = page.waitForEvent('popup')
    await frame.getByRole('button', { name: 'Sign in', exact: true }).click()
    const popup = await popupPromise
    await popup.getByRole('heading', { name: 'Connect Nessie chat', exact: true }).waitFor()
    await capture('choose-team', popup)
    await popup.getByRole('button', { name: 'Continue', exact: true }).click()
    await popup.getByRole('alert').waitFor()
    await capture('sign-in-unavailable', popup)
    await popup.getByRole('button', { name: 'Continue', exact: true }).click()
    await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.ready), true)
    await capture('chat-empty')
    const frameId = await frame.evaluate(() => window.__frameFixtureId)
    const send = async (message, answers) => {
      queue.push(...answers)
      await frame.getByRole('textbox', { name: 'Message', exact: true }).fill(message)
      await frame.getByRole('button', { name: 'Send', exact: true }).click()
    }
    const first = requests.length
    await send('Inspect the page, then fill the visible draft.', inspectionFillAnswers({ target: 'Draft name',
      value: 'Reviewed draft', reply: 'The visible draft is filled.' }))
    await frame.getByText('The visible draft is filled.', { exact: true }).waitFor()
    assert.equal(requests.length - first, 3, 'The independent one-tag frame must preserve explicit inspection refs')
    assert.equal(await frame.getByRole('alert').count(), 0)
    assert.ok(await frame.locator('[data-site-agent-message="user"]').count() > 0)
    assert.ok(await frame.locator('[data-site-agent-message="assistant"]').count() > 0)
    assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.equal(await page.getByRole('textbox', { name: 'Draft name', exact: true }).inputValue(), 'Reviewed draft')
    await capture('chat')
    if (!before) {
    await page.evaluate(() => {
      const base = document.createElement('base')
      base.href = 'https://foreign.example.test/'
      document.head.append(base)
    })
    await send('Open the outside policy link.', [{ reply: '', target: 'Outside policy' },
      { reply: 'That destination is outside this site.' }])
    await frame.getByText('That destination is outside this site.', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).origin, host)
    assert.equal(requests.at(-1).result?.status, 'unsupported')
    assert.equal(requests.at(-1).result?.error, 'navigation_forbidden')
    await page.evaluate(() => document.querySelector('base').remove())
    }
    await send('Open projects.', [{ reply: 'An old external page fact.', target: 'Open projects' },
      { reply: 'External projects is open.' }])
    await page.getByRole('heading', { name: 'External projects', exact: true }).waitFor()
    await frame.getByText('External projects is open.', { exact: true }).waitFor()
    assert.equal(await frame.evaluate(() => window.__frameFixtureId), frameId)
    assert.equal(requests.at(-1).messages.some((message) => message.content.includes('old external page fact')), false)
    await frame.getByRole('textbox', { name: 'Message', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.NessieSiteAgent.frame?.getRootNode()
      .querySelector('.panel')?.hidden)
    await page.locator('[data-nessie-embed-host]').focus()
    await page.keyboard.press('Enter')
    await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    assert.equal(await frame.evaluate(() => window.__frameFixtureId), frameId)
    await page.evaluate(() => window.NessieSiteAgent.dispose())
    assert.equal(await page.locator('[data-nessie-embed-host]').count(), 0)
    assert.deepEqual(errors, [])
  } catch (error) {
    await page.screenshot({ path: resolve(directory, `external-failure-${width}.png`), animations: 'disabled' })
    for (const target of context.pages().filter((target) => !target.isClosed()).slice(-3)) {
      const body = await target.locator('body').innerText({ timeout: 1000 }).catch(() => '(body unavailable)')
      console.error(`External fixture page ${target.url()}: ${body.slice(0, 1500)}`)
    }
    console.error(`External protected-frame browser errors: ${errors.slice(-12).join('\n')}`)
    throw error
  } finally { await context.close() }
}

import assert from 'node:assert/strict'
import { waitForRetainedRoute } from '../support/retained-route.mjs'
import { assertModelFieldDom } from '../support/model-field-dom.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { selectedChannelTab } from '../navigation/lib/page.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { pressHeaderAction } from './harness.mjs'

const directory = process.env.MODEL_NAV_EVIDENCE_DIR
assert.ok(directory && isAbsolute(directory), 'Set absolute external MODEL_NAV_EVIDENCE_DIR')
const inside = relative(REPO_ROOT, resolve(directory))
assert.ok(isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`),
  'Evidence must survive checkout removal')
const phase = process.env.MODEL_NAV_PHASE ?? 'after'
assert.ok(['before', 'after'].includes(phase))
process.env.NESSIE_AGENT_SETUP_E2E_FIXTURE = '1'
process.env.NESSIE_AGENT_STORE_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
let browser
const results = []
try {
  browser = await launchBrowser()
  await mkdir(directory, { recursive: true })
  for (const width of [1280, 390]) {
    for (const consumer of ['new-agent', 'new-agent-levels', 'new-agent-fallback', 'install', 'install-listing']) {
      const isNew = consumer.startsWith('new-agent')
      const hasLevels = consumer === 'new-agent-levels' || consumer === 'new-agent-fallback'
      if (process.env.MODEL_NAV_CASES && !process.env.MODEL_NAV_CASES.split(',').includes(consumer)) continue
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
        locale: 'en-GB', reducedMotion: 'reduce' })
      await context.addInitScript(() => {
        if (location.protocol === 'http:' || location.protocol === 'https:') {
          localStorage.setItem('nessie.theme.choice', 'nebula')
          localStorage.setItem('nessie.theme.applied', 'nebula')
        }
      })
      const errors = []
      context.on('page', page => page.on('pageerror', error => errors.push(String(error))))
      const fixture = isNew ? 'agent-setup' : 'agent-store'
      const query = isNew ? `scenario=new&mode=configure&levels=${hasLevels ? 'three' : 'none'}`
          + (consumer === 'new-agent-fallback' ? '&conversation=fail' : '')
        : `at=/admin/agent-store${consumer === 'install-listing' ? '/refund-desk' : ''}`
      const base = `${ADMIN_URL}/e2e/${fixture}/index.html?navigation=1&unlinked=1&retained=${width === 390 ? '1' : 'split'}&${query}`
      // Preserve the real popup and its requested URL; serve the same actual ConnectionsPage
      // through the local-only fixture instead of requiring a running authenticated API.
      const popupRequests = []
      await context.route('**/settings/accounts?tab=ai', async route => {
        if (!route.request().isNavigationRequest()) return route.continue()
        popupRequests.push(route.request().url())
        const destination = new URL(base)
        destination.searchParams.set('at', '/settings/accounts?tab=ai')
        await route.fulfill({ status: 302, headers: { location: destination.href } })
      })
      const page = await context.newPage()
      page.setDefaultTimeout(60_000)
      page.setDefaultNavigationTimeout(180_000)
      const shot = async (target, state) => {
        await target.evaluate(() => document.fonts.ready)
        await target.screenshot({ path: resolve(directory, `${phase}-model-${width}-${consumer}-${state}.png`),
          animations: 'disabled', caret: 'hide' })
      }
      const ready = async testId => {
        await page.waitForFunction(id => document.querySelector(`[data-testid="${id}"]`)
          || document.body.innerText.startsWith('Unexpected Application Error!'), testId)
        if (!await page.getByTestId(testId).count()) throw new Error(await page.locator('body').innerText())
        await page.getByTestId(testId).waitFor()
      }
      const sourcePath = isNew ? '/admin/agents/new'
        : `/admin/agent-store${consumer === 'install-listing' ? '/refund-desk' : ''}`
      const finish = async () => {
        let conversationPath
        if (isNew && consumer === 'new-agent-fallback') {
          await ready('created-agent-conversation')
          await page.getByRole('alert').filter({ hasText: 'was created' }).waitFor()
          assert.equal(await page.getByTestId('navigation-created-agent').count(), 0)
          await shot(page, 'completed-conversation-retry')
          await page.evaluate(() => { window.__modelAccountFixture.failConversation = false })
          await pressHeaderAction(page, 'Open conversation')
        }
        if (isNew) {
          // Create lands in the new agent's own conversation, which is like any other.
          await ready('agent-session-home')
          conversationPath = await page.evaluate(() => window.__agentSetupRouter.state.location.pathname)
          assert.match(conversationPath, /^\/channels\/[^/]+$/)
          await shot(page, 'completed-conversation')
          // The conversation has no Agent section, and an old link to one opens it on Messages.
          await page.evaluate((path) => window.__agentSetupRouter.navigate(`${path}?tab=agent`, { replace: true }),
            conversationPath)
          await ready('agent-session-home')
          assert.equal(await selectedChannelTab(page), 'Messages')
          assert.equal(await page.getByTestId('channel-agent-panel').count(), 0)
          await shot(page, 'completed-conversation-old-agent-link')
          // The way from there to the agent's setup is the header's doorway to its page.
          await pressHeaderAction(page, 'Open agent page')
        }
        await ready('navigation-created-agent')
        await ready('agent-tab-about')
        await shot(page, 'completed-agent')
        if (isNew) {
          await page.locator('header .page-header-leading button:visible').first().click()
          // Back returns to the conversation the agent's page was opened from.
          await waitForRetainedRoute(page, conversationPath)
          await ready('agent-session-home')
          await shot(page, 'completed-back-conversation')
          // Explicit test navigation through the production route API, after checking Back.
          await page.evaluate(() => window.__fixtureOpenRoute('/admin/agents/new?mode=configure'))
          await page.getByRole('tab', { name: 'Advanced', exact: true }).click()
        } else {
          await page.evaluate(() => window.__fixtureHistoryBack())
          await waitForRetainedRoute(page, sourcePath)
          const doorway = consumer === 'install-listing' ? 'agent-listing-add' : 'agent-listing-card-refund-desk'
          await page.getByTestId(doorway).waitFor()
          assert.equal(await page.getByTestId('install-listing-form').count(), 0,
            'History Back must not reopen the completed install')
          await shot(page, 'completed-back-closed')
          if (consumer === 'install-listing') await page.getByTestId('agent-listing-add').click()
          else await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
        }
        const freshName = isNew ? page.locator('#agent-name')
          : page.getByTestId('install-listing-form').getByLabel('Name')
        assert.equal(await freshName.inputValue(), isNew ? '' : 'Refund Desk', 'success clears the saved draft')
        if (isNew) assert.equal(await page.locator('#agent-system-prompt').inputValue(), '')
        else {
          const fresh = page.getByTestId('install-listing-form')
          assert.equal(await fresh.getByRole('combobox').first().inputValue(), 'Standard')
          assert.equal(await fresh.getByLabel('What it learned (6)').isChecked(), true)
          assert.equal(await fresh.getByTestId('install-visibility').getByRole('radio', { name: 'Private' })
            .getAttribute('aria-checked'), 'false')
          assert.equal(await fresh.getByTestId('install-app-stripe').getByRole('switch')
            .getAttribute('aria-checked'), 'true')
          await fresh.getByTestId('install-choose-tools').click()
          assert.equal(await fresh.getByTestId('install-tools').getByLabel('Web search').isChecked(), true)
        }
        await freshName.scrollIntoViewIfNeeded()
        await shot(page, 'fresh-form')
      }
      await page.goto(base)
      let form
      const editInstall = async value => {
        await form.getByLabel('Name').fill(value)
        await form.getByTestId('install-visibility').getByRole('radio', { name: 'Private' }).click()
        await form.getByLabel('What it learned (6)').uncheck()
        if (await form.getByRole('combobox').first().inputValue() !== 'Deep work') {
          await form.getByRole('combobox').first().click()
          await page.getByRole('listbox').getByText('Deep work', { exact: true }).click()
        }
        if (!await form.getByTestId('install-tools').isVisible()) {
          await form.getByTestId('install-choose-tools').click()
        }
        await form.getByTestId('install-tools').getByLabel('Web search').uncheck()
        const stripe = form.getByTestId('install-app-stripe').getByRole('switch')
        if (await stripe.getAttribute('aria-checked') === 'true') await stripe.click()
      }
      const restartInstallDocument = async () => {
        await name.scrollIntoViewIfNeeded()
        await shot(page, 'before-reload')
        if (phase === 'after') await page.waitForFunction(() => Object.keys(localStorage)
          .filter(key => key.includes('agent-store-install'))
          .some(key => localStorage.getItem(key)?.includes('Immediate account draft')))
        const at = await page.evaluate(() => {
          const location = window.__agentStoreRouter.state.location
          return `${location.pathname}${location.search}${location.hash}`
        })
        const restarted = new URL(base)
        restarted.searchParams.set('at', at)
        // Full document restart, preserving the current production route and browser storage.
        await page.goto(restarted.href)
        if (phase === 'before') {
          await page.getByTestId(consumer === 'install-listing' ? 'agent-listing-add'
            : 'agent-listing-card-refund-desk').waitFor()
          assert.equal(await form.count(), 0, 'baseline route does not own the modal after document restart')
          await shot(page, 'reload-modal-lost')
          if (consumer === 'install-listing') await page.getByTestId('agent-listing-add').click()
          else await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
          await editInstall('Immediate account draft')
        } else {
          await form.waitFor()
          assert.equal(await name.inputValue(), 'Immediate account draft')
          assert.equal(await form.getByRole('combobox').first().inputValue(), 'Deep work')
          assert.equal(await form.getByLabel('What it learned (6)').isChecked(), false)
          assert.equal(await form.getByTestId('install-visibility').getByRole('radio', { name: 'Private' })
            .getAttribute('aria-checked'), 'true')
          assert.equal(await form.getByTestId('install-app-stripe').getByRole('switch')
            .getAttribute('aria-checked'), 'false')
          await form.getByTestId('install-choose-tools').click()
          assert.equal(await form.getByTestId('install-tools').getByLabel('Web search').isChecked(), false)
          await name.scrollIntoViewIfNeeded()
          await shot(page, 'reload-restored-draft')
        }
      }
      if (isNew) {
        await page.locator('#agent-name').fill('Account setup draft')
        await page.locator('#agent-system-prompt').fill('Keep these instructions while I connect my model account.')
        form = page
        if (hasLevels) {
          await page.getByTestId('agent-model-more').locator('summary').click()
        }
      } else {
        if (consumer === 'install-listing') await page.getByTestId('agent-listing-add').click()
        else await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
        form = page.getByTestId('install-listing-form')
        await editInstall('Account setup draft')
      }
      const name = isNew ? page.locator('#agent-name') : form.getByLabel('Name')
      await name.scrollIntoViewIfNeeded()
      if (phase === 'after') await assertModelFieldDom(form)
      await shot(page, 'draft-form')
      await form.getByRole('combobox').first().click()
      await page.getByRole('option', { name: 'Link a personal subscription…', exact: true })
        .scrollIntoViewIfNeeded()
      await shot(page, 'model-menu')
      if (process.env.MODEL_NAV_MENU_ONLY === '1') {
        await context.close()
        continue
      }
      if (phase === 'after') {
        await page.getByRole('option', { name: 'Link a personal subscription…', exact: true }).click()
        await page.getByText('No personal subscriptions linked', { exact: true }).waitFor()
        assert.equal(context.pages().length, 1, 'repair stays in the original browser tab')
        await shot(page, 'accounts-same-tab')
        const back = async () => {
          await page.evaluate(() => window.__fixtureHistoryBack())
          await waitForRetainedRoute(page, sourcePath)
          await name.waitFor()
          if (hasLevels) {
            const more = page.getByTestId('agent-model-more')
            if (!await more.evaluate(element => element.open)) await more.locator('summary').click()
          }
        }
        await back()
        assert.equal(await name.inputValue(), 'Account setup draft')
        if (isNew) {
          assert.equal(await page.locator('#agent-system-prompt').inputValue(),
            'Keep these instructions while I connect my model account.')
        } else {
          assert.equal(await form.getByTestId('install-visibility').getByRole('radio', { name: 'Private' })
            .getAttribute('aria-checked'), 'true')
          assert.equal(await form.getByLabel('What it learned (6)').isChecked(), false)
          assert.equal(await form.getByRole('combobox').first().inputValue(), 'Deep work')
          assert.equal(await form.getByTestId('install-app-stripe').getByRole('switch')
            .getAttribute('aria-checked'), 'false')
          if (!await form.getByTestId('install-tools').isVisible()) {
            await form.getByTestId('install-choose-tools').click()
          }
          assert.equal(await form.getByTestId('install-tools').getByLabel('Web search').isChecked(), false)
        }
        await shot(page, 'back-restored-draft')
        // No debounce wait: departure immediately follows the last edit.
        await page.evaluate(() => { window.__accountImmediateStarted = performance.now() })
        await name.fill('Immediate account draft')
        const helper = form.getByRole('link', { name: 'Connected accounts', exact: true })
        await helper.press('Enter')
        const departureMs = await page.evaluate(() => performance.now() - window.__accountImmediateStarted)
        assert.ok(departureMs < 300, `immediate departure took ${departureMs} ms; debounce case was not exercised`)
        await page.getByText('No personal subscriptions linked', { exact: true }).waitFor()
        await back()
        assert.equal(await name.inputValue(), 'Immediate account draft', 'the retained form keeps the last edit')
        await shot(page, 'immediate-back-restored')
        if (!isNew) {
          await restartInstallDocument()
          await form.getByRole('button', { name: 'Cancel', exact: true }).click()
          await form.waitFor({ state: 'detached' })
          assert.equal(await page.getByTestId('install-listing-form').count(), 0)
          await shot(page, 'closed')
          if (consumer === 'install-listing') await page.getByTestId('agent-listing-add').click()
          else await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
          assert.equal(await name.inputValue(), 'Immediate account draft', 'normal close preserves the draft')
          await shot(page, 'reopened-draft')
          await form.getByTestId('install-submit').click()
        } else {
          await page.getByRole('button', { name: 'Create agent', exact: true }).click()
        }
        await finish()
        assert.deepEqual(errors, [], 'no uncaught browser errors')
        results.push({ width, consumer, sameTab: true, backRestoresDraft: true,
          immediateDeparturePreservesDraft: true, actualCompletionDestination: true, successClearsDraft: true })
        console.log(`After account repair ${consumer} ${width}: Back, draft, completion and clearing passed`)
        await context.close()
        continue
      }
      const popupPromise = context.waitForEvent('page')
      await page.getByRole('option', { name: 'Link a personal subscription…', exact: true }).click()
      const popup = await popupPromise
      await popup.waitForLoadState('domcontentloaded')
      await popup.getByText('No personal subscriptions linked', { exact: true }).waitFor()
      assert.equal(popupRequests.length, 1, 'combobox opens a real new document at the canonical accounts URL')
      await shot(popup, 'accounts-new-tab')
      assert.equal(await name.inputValue(), 'Account setup draft', 'original form stays intact while popup is open')
      await shot(page, 'original-draft')
      await popup.close()
      const connectedAccounts = form.getByRole('link', { name: 'Connected accounts', exact: true })
      await connectedAccounts.focus()
      await connectedAccounts.press('Enter')
      let sameTab
      if (isNew) {
        const guard = page.getByRole('dialog', { name: 'Discard your changes?' })
        await guard.waitFor()
        await shot(page, 'same-tab-leave-guard')
        await guard.getByRole('button', { name: 'Stay', exact: true }).click()
        assert.equal(await name.inputValue(), 'Account setup draft')
        sameTab = 'guard requires discard to leave'
      } else {
        await page.getByText('No personal subscriptions linked', { exact: true }).waitFor()
        await shot(page, 'same-tab-accounts')
        await page.evaluate(() => window.__fixtureHistoryBack())
        await waitForRetainedRoute(page, sourcePath)
        await form.waitFor()
        assert.equal(await name.inputValue(), 'Account setup draft')
        await shot(page, 'back-restored-draft')
        sameTab = 'retained viewport keeps the original modal and local draft'

      }
      if (isNew) {
        await name.fill('Immediate account draft')
        await page.getByRole('button', { name: 'Create agent', exact: true }).click()
      } else {
        await editInstall('Immediate account draft')
        await restartInstallDocument()
        await form.getByRole('button', { name: 'Cancel', exact: true }).click()
        await form.waitFor({ state: 'detached' })
        assert.equal(await page.getByTestId('install-listing-form').count(), 0)
        await shot(page, 'closed')
        if (consumer === 'install-listing') await page.getByTestId('agent-listing-add').click()
        else await page.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
        assert.equal(await name.inputValue(), 'Refund Desk', 'baseline normal close loses editable choices')
        await shot(page, 'reopened-draft')
        await editInstall('Immediate account draft')
        await shot(page, 'reentered-draft')
        await form.getByTestId('install-submit').click()
      }
      await finish()
      assert.deepEqual(errors, [], 'no uncaught browser errors')
      results.push({ width, consumer, popupPreservesDraft: true, popupUrl: popupRequests[0], sameTab })
      console.log(`Before account navigation ${consumer} ${width}: popup draft and same-tab behavior confirmed`)
      await context.close()
    }
  }
  if (process.env.MODEL_NAV_MENU_ONLY !== '1') await writeFile(resolve(directory, `${phase}-model-results.json`), `${JSON.stringify(results, null, 2)}\n`)
} catch (error) {
  for (const [index, page] of (browser?.contexts().flatMap(context => context.pages()) ?? []).entries()) {
    await page.screenshot({ path: resolve(directory, `failure-${phase}-${index}.png`) }).catch(() => undefined)
    console.error(await page.locator('body').innerText().catch(() => 'Page unavailable'))
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}

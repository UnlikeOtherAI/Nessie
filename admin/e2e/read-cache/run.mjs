import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { pushPath } from '../navigation/lib/page.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { agents, ids, menuSavedReadFixture, privateBody, profileName, task } from './menu-fixture.mjs'

const output = process.env.MENU_SAVED_READ_EVIDENCE_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/read-cache')
const phase = process.env.MENU_SAVED_READ_PHASE ?? 'all'
assert(['all', 'board', 'review', 'cold'].includes(phase), 'MENU_SAVED_READ_PHASE must be all, board, review or cold')
const results = []
const saved = (page) => page.evaluate(() => Object.keys(localStorage)
  .filter((key) => key.endsWith(':nessie.read-cache.v2')).map((key) => localStorage.getItem(key)).join(''))
const waitSaved = (page, text) => page.waitForFunction((value) => Object.keys(localStorage)
  .some((key) => key.endsWith(':nessie.read-cache.v2') && localStorage.getItem(key)?.includes(value)), text)
const waitNoSaved = (page, text) => page.waitForFunction((value) => Object.keys(localStorage)
  .every((key) => !key.endsWith(':nessie.read-cache.v2') || !localStorage.getItem(key)?.includes(value)), text)
const waitSavedDirectory = (page) => page.waitForFunction(() => {
  const search = new URLSearchParams(location.search)
  return Object.keys(localStorage).some((key) => {
    if (!key.endsWith(':nessie.read-cache.v2')) return false
    const snapshot = JSON.parse(localStorage.getItem(key))
    return snapshot.entries.some((entry) => entry.key[0] === 'projects' && entry.key[1] === 'directory'
      && entry.key[2] === '{}' && entry.key[3] === search.get('cursor')
      && entry.key[4] === (search.get('direction') ?? 'forward') && entry.key[5] === 25)
  })
})
const waitSavedBoard = (page, title) => page.waitForFunction(({ projectId, boardId, title: expected }) =>
  Object.keys(localStorage).some((key) => {
    if (!key.endsWith(':nessie.read-cache.v2')) return false
    return JSON.parse(localStorage.getItem(key)).entries.some((entry) => entry.key.length === 5
      && entry.key[0] === 'tasks' && entry.key[1] === projectId && entry.key[2] === 'board'
      && entry.key[3] === boardId && entry.key[4] === 'cards'
      && entry.data.tasks.some((card) => card.title === expected))
  }), { projectId: ids.project, boardId: ids.board, title })
// Every slide, fade and fold has finished. A loading placeholder (`SkeletonBlock`) shimmers for as
// long as its read is held, by design (docs/navigation/content-and-drafts.md, "Initial loading uses
// skeletons"), so that one endless shimmer is the only motion allowed to go on.
const waitMotionSettled = (page) => page.waitForFunction(() => document.getAnimations().every((animation) =>
  animation.playState !== 'running' || animation.effect?.target?.classList.contains('animate-pulse')))
const visible = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true })
const current = (page) => page.locator('[data-phone-navigation-layer="current"]')
const directory = (page) => page.getByRole('table').filter({ visible: true })
const project = (page, text) => directory(page).getByText(text, { exact: true })
const member = (page) => directory(page).getByText(profileName)

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const fixture = menuSavedReadFixture()
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'menu-saved-read-fixture' })
    const { page, errors } = await context.newPage()
    page.on('console', (message) => {
      if (message.type() === 'error') console.error('browser console error', message.text())
      if (message.type() === 'error' && message.text().includes('React Router caught')) errors.push(message.text())
    })
    await page.addInitScript((agentIds) => {
      localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
        JSON.stringify(Object.fromEntries(agentIds.map((id) => [id, true]))))
      // Only plant legacy files once: migration is tested across real reloads.
      if (!localStorage.getItem('menu-migration-seeded')) {
        localStorage.setItem('nessie.read-cache.v1', 'FORBIDDEN_LEGACY_PROFILE')
        localStorage.setItem('nessie.content.v1:another-team:nessie.read-cache.v1', 'FORBIDDEN_LEGACY_PROFILE')
        localStorage.setItem('menu-migration-seeded', '1')
      }
    }, agents.map((agent) => agent.id))
    await page.addInitScript(() => {
      window.menuOpeningTitles = []
      document.addEventListener('focusin', (event) => {
        const field = event.target
        if (!window.menuBlurOpeningTitle || !(field instanceof HTMLInputElement)
          || !field.closest('[role=\"dialog\"]')
          || ![...field.labels ?? []].some((label) => label.textContent.startsWith('Title'))) return
        window.menuBlurOpeningTitle = false
        window.menuOpeningTitles.push(field.value)
        field.blur()
      }, true)
    })
    let activitySocket
    await page.routeWebSocket('**/api/v1/messaging/activity*', (ws) => {
      activitySocket = ws
      ws.onMessage((raw) => {
        const message = JSON.parse(String(raw))
        if (message.type === 'set_subscriptions') ws.send(JSON.stringify({
          type: 'subscribed', scopes: message.scopes, snapshot: { agents: [] },
        }))
      })
    })
    const shot = (state) => page.screenshot({ path: resolve(output, `${name}-${state}.png`) })
    const go = (path) => page.goto(`${ADMIN_URL}${path}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    try {
      if (phase !== 'board') {
        fixture.hold(true)
        await go('/channels')
        assert.equal(await page.locator('script[src="/@vite/client"]').count(), 1,
          'the actual browser document is served by this worktree Vite source server')
        const coldLoading = page.locator(`#sidebar-agent-sessions-${agents[0].id}`).getByRole('status')
        await coldLoading.waitFor()
        // The project list above Direct mounts independently. Let all 31 rows
        // take their space before scrolling the held agent branch into view.
        await visible(page, 'Project 31').waitFor()
        await waitMotionSettled(page)
        await coldLoading.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
        assert.equal(await page.getByTestId('agent-session-sidebar-row').count(), 0)
        await waitMotionSettled(page)
        const coldBounds = await coldLoading.boundingBox()
        assert(coldBounds && coldBounds.y >= 0 && coldBounds.y + coldBounds.height <= page.viewportSize().height)
        assert(fixture.pending.includes(`/api/v1/agents/${agents[0].id}/conversation-summaries`))
        await shot('cold-held')
        if (phase === 'cold') {
          assert.deepEqual(errors, [])
          assert.deepEqual(fixture.unexpected, [])
          results.push({ viewport: name, scenario: 'held agent loading marker visible after settled navigation', passed: true })
          continue
        }
        fixture.release()
        await visible(page, 'Colleague 5 conversation 1').waitFor()
        await visible(page, 'Jakub Rafaj').waitFor()
        if (phase === 'all') {
          for (const agent of agents) {
            await waitSaved(page, `${agent.name} conversation 1`)
            await waitSaved(page, `${agent.name} weekly report`)
          }
          assert.equal(await page.evaluate(() => Object.values(localStorage)
            .some((value) => value?.includes('FORBIDDEN_LEGACY_PROFILE'))), false)
          const before = await saved(page)
          assert(before.includes('Jakub Rafaj'), 'scoped people display labels are saved for navigation')
          assert(!before.includes('jakub@example.test'), 'directory email remains live')
          fixture.hold()
          await page.reload({ waitUntil: 'domcontentloaded' })
          const restoredBranches = []
          for (const agent of agents) {
            const branch = page.locator(`#sidebar-agent-sessions-${agent.id}`)
            const ongoing = branch.getByTestId('agent-session-sidebar-ongoing-row')
            await ongoing.getByText(`${agent.name} weekly report`, { exact: true }).waitFor()
            assert.equal(await ongoing.count(), 1)
            for (let index = 1; index <= 5; index++) await visible(page, `${agent.name} conversation ${index}`).waitFor()
            const titles = await branch.getByTestId('agent-session-sidebar-row').allTextContents()
            assert.equal(titles.length, 5)
            const positions = Array.from({ length: 5 }, (_, index) =>
              titles.findIndex((title) => title.includes(`${agent.name} conversation ${index + 1}`)))
            assert(positions.every((position, index) => position === index),
              `${agent.name}'s five most recent ordinary titles retain order`)
            assert.equal(await visible(page, `${agent.name} conversation 6`).count(), 0)
            restoredBranches.push({ agentId: agent.id,
              titles: positions.map((position) => titles[position]), positions })
            await visible(page, `${agent.name} conversation 5`)
              .scrollIntoViewIfNeeded()
            await shot(`restored-agent-${agents.indexOf(agent) + 1}-held`)
          }
          for (const path of ['/api/v1/agents', '/api/v1/messaging/channels', ...agents.map((agent) =>
            `/api/v1/agents/${agent.id}/conversation-summaries`)]) {
            assert(fixture.pending.includes(path), `${path} remains held while names are visible`)
          }
          await visible(page, 'Jakub Rafaj').waitFor()
          await shot('five-restored-held')
          await visible(page, 'Colleague 5 conversation 1').scrollIntoViewIfNeeded()
          await shot('five-restored-last-held')
          fixture.release()
          await visible(page, 'Colleague 5 conversation 1').waitFor()
          await visible(page, 'Jakub Rafaj').waitFor()
          await shot('five-settled')
          await page.getByRole('button', { name: 'Load more conversations with CTO', exact: true }).click()
          await visible(page, 'CTO conversation 15').waitFor()
          await page.getByRole('button', { name: 'Load more conversations with CTO', exact: true }).click()
          await visible(page, 'CTO conversation 20').waitFor()
          await shot('more')
          results.push({ viewport: name, scenario: 'five recent ordinary titles in each of five expanded agents restore in order',
            heldRequests: [...fixture.pending], restoredBranches, passed: true })
        }

        await pushPath(page, '/projects/directory')
        await project(page, 'Project 25').waitFor()
        await member(page).first().waitFor()
        await waitSavedDirectory(page)
        const directorySnapshot = await saved(page)
        assert(!directorySnapshot.includes(profileName), 'directory members remain live')
        assert(directorySnapshot.includes('"directory","{}",null,"forward",25'))
        fixture.hold()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await project(page, 'Project 25').waitFor()
        assert(fixture.pending.includes('/api/v1/tasks/projects/directory'))
        assert.equal(await visible(page, profileName).count(), 0, 'no saved member labels or false empty-member claim')
        await current(page).getByRole('button', { name: 'Next page', exact: true }).waitFor()
        await shot('directory-restored-held')
        fixture.release()
        await member(page).first().waitFor()
        await current(page).getByRole('button', { name: 'Next page', exact: true }).click()
        await project(page, 'Project 31').waitFor()
        assert(fixture.directoryRequests.some((request) => request.cursor === '25'
          && request.direction === 'forward' && request.limit === '25'))
        await waitSavedDirectory(page)
        fixture.hold()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await project(page, 'Project 31').waitFor()
        assert.equal(await project(page, 'Project 25').count(), 0, 'page one cannot masquerade as page two')
        await shot('directory-page-two-held')
        fixture.release()
        await member(page).first().waitFor()
        await current(page).getByRole('button', { name: 'Previous page', exact: true }).click()
        await project(page, 'Project 25').waitFor()
        assert(fixture.directoryRequests.some((request) => request.cursor === '25' && request.direction === 'backward'))

        fixture.fail()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
        await project(page, 'Project 25').waitFor()
        await project(page, 'Project 25').scrollIntoViewIfNeeded()
        assert(await directory(page).evaluate((node) => node.closest('.admin-page-body').scrollTop > 0))
        const rowBounds = await project(page, 'Project 25').boundingBox()
        assert(rowBounds && rowBounds.y >= 0
          && rowBounds.y + rowBounds.height <= page.viewportSize().height)
        const retryBounds = await page.getByRole('button', { name: 'Retry', exact: true }).boundingBox()
        assert(retryBounds && retryBounds.y >= 0 && retryBounds.y + retryBounds.height <= page.viewportSize().height,
          'Retry stays visible even while the saved directory is scrolled to its final row')
        await waitMotionSettled(page)
        await shot('directory-error-retry')
        fixture.recover()
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
        await member(page).first().waitFor()
        await shot('directory-settled')

        // A restored project row remains a normal destination doorway while the
        // server, rather than persisted access flags, owns the detail decision.
        fixture.hold()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await current(page).getByRole('button', { name: 'Open Delivery', exact: true }).click()
        await page.waitForURL((url) => url.pathname === `/projects/${ids.project}`
          || url.pathname === `/projects/${ids.project}/board`)
        await shot('restored-project-doorway-held')
        fixture.release()
        const boardDoorway = current(page).getByRole('navigation', { name: 'Project sections', exact: true })
          .locator(`a[href="/projects/${ids.project}/board"]`)
        await boardDoorway.getByText('Boards', { exact: true }).waitFor()
        await shot('project-overview-board-doorway')
        await boardDoorway.click()
        await visible(page, 'Saved delivery ticket').waitFor()
        await waitSavedBoard(page, 'Saved delivery ticket')
      } else {
        await go(`/projects/${ids.project}/board`)
        assert.equal(await page.locator('script[src="/@vite/client"]').count(), 1)
        await visible(page, 'Saved delivery ticket').waitFor()
        await waitSavedBoard(page, 'Saved delivery ticket')
      }
      if (phase === 'review') {
        await page.evaluate(() => {
          window.menuCreateEvents = []
          window.navigation.addEventListener('currententrychange', () => {
            window.menuCreateEvents.push({ kind: 'navigation',
              pathname: location.pathname, search: location.search, key: history.state?.key })
          })
          let previousCount = 0
          new MutationObserver(() => {
            const count = document.querySelectorAll('[role="dialog"]').length
            if (count !== previousCount) window.menuCreateEvents.push({ kind: 'dialogs', count })
            previousCount = count
          }).observe(document.body, { childList: true, subtree: true })
        })
        await page.getByRole('button', { name: 'New task', exact: true }).click()
        await page.getByRole('dialog', { name: 'New task', exact: true }).waitFor()
        const createTitle = page.getByRole('dialog').getByRole('textbox', { name: 'Title' })
        await createTitle.fill('Retained new-ticket draft')
        await page.getByRole('dialog').locator('button[aria-label="Close"]').click()
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        await page.getByRole('button', { name: 'New task', exact: true }).click()
        await page.getByRole('dialog', { name: 'New task', exact: true }).waitFor()
        assert.equal(await createTitle.inputValue(), 'Retained new-ticket draft')
        await shot('create-draft-reopened')
        await createTitle.fill('')
        await page.getByRole('dialog').locator('button[aria-label="Close"]').click()
        await page.getByRole('dialog').waitFor({ state: 'detached' })
      }
      const cardsSnapshot = await saved(page)
      for (const value of [profileName, privateBody, 'viewerCanEdit', 'fieldValues', 'ownerName', 'assigneeName']) {
        assert(!cardsSnapshot.includes(value), `${value} is absent from the entire snapshot`)
      }
      fixture.hold()
      fixture.update()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await visible(page, 'Saved delivery ticket').waitFor()
      assert(fixture.pending.some((path) => path.endsWith('/tasks')))
      assert.equal(await page.locator('[data-skeleton="board"]').count(), 0)
      assert.equal(await visible(page, privateBody).count(), 0)
      assert.equal(await visible(page, profileName).count(), 0)
      assert.equal(await page.getByRole('button', { name: /Reorder Saved delivery ticket/u }).count(), 0)
      assert.equal(await visible(page, 'Untitled task').count(), 0, 'unresolved epic titles are not declared untitled')
      // The saved card keeps its group and progress, but the epic title may
      // be a body excerpt. The header names the pending title until it loads.
      const epicHeader = page.locator('[data-kanban-epic]').filter({ hasText: 'Saved delivery ticket' })
        .locator('[data-kanban-group-open]')
      await epicHeader.getByText('Loading…', { exact: true }).waitFor()
      assert.equal((await epicHeader.locator('[data-epic-progress]').innerText()).trim(), '0/1')
      await shot('board-cards-restored-held')
      const detailRequested = page.waitForRequest((request) =>
        new URL(request.url()).pathname === `/api/v1/tasks/${task.id}`)
      await page.evaluate(() => { window.menuBlurOpeningTitle = true })
      await visible(page, 'Saved delivery ticket').click()
      await page.waitForURL((url) => url.searchParams.get('task') === task.id)
      await detailRequested
      assert.equal(await page.getByRole('dialog').count(), 0, 'the full dialog waits for its live record')
      await shot('restored-card-detail-held')
      fixture.release()
      await page.getByRole('dialog').waitFor()
      await page.getByRole('dialog').getByText(privateBody, { exact: true }).first().waitFor()
      assert.deepEqual(await page.evaluate(() => window.menuOpeningTitles), ['Updated delivery ticket'],
        'the first layout focus/blur already sees the live task title')
      const titleInput = page.getByRole('dialog').getByRole('textbox', { name: 'Title' })
      assert.equal(await titleInput.inputValue(), 'Updated delivery ticket')
      assert.equal(await page.getByText('A ticket needs a title. Until it has one, it keeps the old title.', { exact: true }).count(), 0)
      await titleInput.focus()
      await titleInput.press('Tab')
      assert.equal(await titleInput.inputValue(), 'Updated delivery ticket')
      assert.equal(await page.getByText('A ticket needs a title. Until it has one, it keeps the old title.', { exact: true }).count(), 0)
      if (phase === 'review') {
        await titleInput.fill('Same task local title')
        const updatedAt = fixture.refreshDetail('Refreshed server title')
        const refreshed = page.waitForResponse((response) =>
          new URL(response.url()).pathname === `/api/v1/tasks/${task.id}`)
        activitySocket.send(JSON.stringify({ type: 'event', event: 'task.updated', ts: new Date().toISOString(),
          data: { taskId: task.id, status: 'inbox' } }))
        assert.equal((await (await refreshed).json()).data.updatedAt, updatedAt)
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        assert.equal(await titleInput.inputValue(), 'Same task local title', 'same-id refresh keeps the active edit')
        const localField = await titleInput.elementHandle()
        const transitionsBefore = fixture.calls.filter((path) => path.endsWith('/transition')).length
        fixture.holdPatch()
        const patchStarted = page.waitForRequest((request) => request.method() === 'PATCH'
          && new URL(request.url()).pathname === `/api/v1/tasks/${task.id}`)
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel task', exact: true }).click()
        const freshConfirmation = page.getByRole('dialog', { name: 'Cancel “Refreshed server title”?', exact: true })
        await freshConfirmation.waitFor()
        await patchStarted
        assert.deepEqual(await localField.evaluate((node) => ({ connected: node.isConnected, value: node.value })),
          { connected: true, value: 'Same task local title' })
        await shot('same-task-canonical-refresh')
        await freshConfirmation.getByTestId('confirm-dialog-cancel').click()
        await freshConfirmation.waitFor({ state: 'detached' })
        assert.equal(await titleInput.inputValue(), 'Same task local title')
        assert.equal(fixture.calls.filter((path) => path.endsWith('/transition')).length, transitionsBefore)
        const savedLocalTitle = page.waitForResponse(async (response) => response.request().method() === 'GET'
          && new URL(response.url()).pathname === `/api/v1/tasks/${task.id}`
          && (await response.json()).data?.title === 'Same task local title')
        fixture.releasePatch()
        await savedLocalTitle
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        const restoredTitle = page.waitForResponse((response) => response.request().method() === 'GET'
          && new URL(response.url()).pathname === `/api/v1/tasks/${task.id}`)
        await titleInput.fill('Updated delivery ticket')
        await titleInput.press('Tab')
        assert.equal((await (await restoredTitle).json()).data.title, 'Updated delivery ticket')
      }
      await shot('ticket-detail')
      await page.goBack()
      await page.waitForURL((url) => !url.searchParams.has('task'))
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await visible(page, 'Updated delivery ticket').waitFor()
      await shot('board-cards-settled')
      await shot('board-back')

      // Drive the real transition hook through Cancel task. A late mutation
      // failure must not roll its old board/card snapshots back over a refusal.
      await waitSavedBoard(page, 'Updated delivery ticket')
      await visible(page, 'Updated delivery ticket').click()
      await page.waitForURL((url) => url.searchParams.get('task') === task.id)
      await page.getByRole('dialog').getByText(privateBody, { exact: true }).first().waitFor()
      await waitMotionSettled(page)
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel task', exact: true }).click()
      fixture.holdTransition()
      const transitionPath = `/api/v1/tasks/${task.id}/transition`
      const started = page.waitForRequest((request) => new URL(request.url()).pathname === transitionPath)
      await page.getByRole('dialog', { name: 'Cancel “Updated delivery ticket”?', exact: true })
        .getByRole('button', { name: 'Cancel task', exact: true }).click()
      await started
      fixture.failTasks(403)
      const refused = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/tasks')
        && response.status() === 403)
      assert(activitySocket)
      activitySocket.send(JSON.stringify({ type: 'event', event: 'task.updated', ts: new Date().toISOString(),
        data: { taskId: task.id, status: 'inbox' } }))
      await refused
      await waitNoSaved(page, 'Updated delivery ticket')
      assert(!(await saved(page)).includes('Updated delivery ticket'))
      await shot('rollback-refusal-mutation-held')
      fixture.failTasks(503)
      const failed = page.waitForResponse((response) => new URL(response.url()).pathname === transitionPath)
      fixture.failTransition()
      await failed
      await page.getByRole('dialog').getByRole('alert')
        .filter({ hasText: 'The service is temporarily unavailable. Try again in a moment.' }).waitFor()
      await page.getByRole('dialog').locator('form').getByRole('button', { name: 'Close', exact: true }).click()
      await current(page).getByRole('button', { name: 'Retry', exact: true }).waitFor()
      assert.equal(await visible(page, 'Updated delivery ticket').count(), 0)
      assert(!(await saved(page)).includes('Updated delivery ticket'))
      await shot('rollback-failed-no-revival')
      fixture.hold()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('[data-skeleton="board"]').waitFor()
      assert.equal(await visible(page, 'Updated delivery ticket').count(), 0)
      await shot('rollback-refusal-immediate-reload')
      fixture.recoverTasks()
      fixture.release()
      await visible(page, 'Updated delivery ticket').waitFor()
      await waitSavedBoard(page, 'Updated delivery ticket')

      fixture.hold()
      await go(`/projects/${ids.project}/board?assignee=unassigned`)
      await page.locator('[data-skeleton="board"]').waitFor()
      await shot('board-unknown-filter-held')
      fixture.failTasks()
      fixture.release()
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      assert.equal(await visible(page, 'No cards for this assignee.').count(), 0)
      await shot('board-unknown-filter-error')
      fixture.recoverTasks()
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await pushPath(page, `/projects/${ids.project}/board`)
      await visible(page, 'Updated delivery ticket').waitFor()

      await pushPath(page, '/projects/directory')
      await project(page, 'Project 25').waitFor()
      await waitSavedDirectory(page)
      fixture.switchUser()
      fixture.hold()
      await page.reload({ waitUntil: 'domcontentloaded' })
      const loadingDirectory = current(page).getByRole('status', { name: 'Loading projects…', exact: true })
      await loadingDirectory.waitFor()
      assert.equal(await project(page, 'Project 25').count(), 0)
      await shot('other-person-held')
      fixture.release()
      await project(page, 'Project 25').waitFor()
      await waitSavedDirectory(page)
      fixture.fail(403)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current(page).getByRole('button', { name: 'Retry', exact: true }).waitFor()
      assert.equal(await project(page, 'Project 25').count(), 0, 'refusal removes the formerly saved directory')
      fixture.hold()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await loadingDirectory.waitFor()
      assert.equal(await project(page, 'Project 25').count(), 0, 'immediate reload cannot revive refused rows')
      await shot('directory-refusal-immediate-reload')
      fixture.recover()
      fixture.release()
      await project(page, 'Project 25').waitFor()
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unexpected, [], 'every synthetic API response needs an explicit contract')
      results.push({ viewport: name,
        scenario: phase === 'board'
          ? 'safe cards/detail, transition refusal rollback, filters, account and directory-refusal reload'
          : 'project paging/Retry, safe cards/detail, account isolation and refusal reload', passed: true })
      console.log(`read-cache: ${name} menu, project directory, safe cards, detail and account isolation passed`)
    } catch (error) {
      console.error('dialog lifecycle', JSON.stringify(await page.evaluate(() => ({
        url: location.href, createEvents: window.menuCreateEvents,
        dialogs: [...document.querySelectorAll('[role="dialog"]')].map((node) => node.outerHTML.slice(-2500)),
      })), null, 2))
      await shot('failure')
      console.error({ errors, pending: fixture.pending, recent: fixture.calls.slice(-20), saved: await saved(page) })
      throw error
    } finally { fixture.release(); fixture.releasePatch(); fixture.failTransition(); await context.close() }
  }
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify({ phase, results }, null, 2))
} finally { await browser.close(); await stopProcess(admin) }

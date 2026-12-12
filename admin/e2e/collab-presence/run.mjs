#!/usr/bin/env node
// Collaboration presence, state by state, over the fixture in `fixture.mjs`:
//
//   COLLAB_PRESENCE_EVIDENCE_DIR=… pnpm --filter @nessie/admin test:e2e:collab-presence
//
// Every state in docs/plans/2026-11-03-collaboration-presence/ui.md §7 is
// fed into the real reader, editor and spreadsheet pane at 1280 and 390, in
// the light and the dark theme, and screenshotted. The real two-person
// journey against the API (work-split.md §Journey) is `journey.mjs`.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import {
  agent, cells, documentId, dropLanes, feed, fileNodeId, frame, installPresenceFixture, people, section,
  sheetId, spaceId,
} from './fixture.mjs'

const output = process.env.COLLAB_PRESENCE_EVIDENCE_DIR
if (!output) throw new Error('Set COLLAB_PRESENCE_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })

const [dana, sam, mira, ...others] = people
const doc = (input) => frame({ resourceId: documentId, ...input })
const presence = (events) => events.map((event) => ['collab.presence', event])
// The server stamps whose leave it is; a receiver drops only that participant's client.
const leave = (clientId, who) => ['collab.presence.leave', { resourceId: documentId, clientId, participantKey: who }]
const userKey = (person) => `user:${person.id}`
const until = async (label, check, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((done) => { setTimeout(done, 100) })
  }
}

const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const theme of ['nessie', 'midnight']) {
    for (const width of [1280, 390]) {
      const phone = width < 640
      const tag = `${width}-${theme === 'midnight' ? 'dark' : 'light'}`
      const context = await browser.newContext({
        deviceScaleFactor: 2, hasTouch: phone, viewport: { width, height: 900 },
      })
      const { posts } = await installPresenceFixture(context, { theme })
      const page = await context.newPage()
      page.setDefaultTimeout(15_000)
      page.setDefaultNavigationTimeout(120_000)
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      const shot = async (name) => {
        await page.waitForTimeout(250)
        await page.screenshot({ path: resolve(output, `${tag}-${name}.png`), animations: 'disabled' })
        console.log(`captured ${tag} ${name}`)
      }
      const strip = page.locator('[data-testid="collab-presence-strip"]:visible')
      const tiles = page.locator('[data-testid="collab-presence-tile"]:visible')
      const marks = page.getByTestId('collab-presence-mark')
      const popover = page.getByTestId('collab-presence-popover')
      const openDocument = async () => {
        await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?pageId=${documentId}&view=tree`)
        await page.getByRole('heading', { name: 'Pricing' }).first().waitFor()
        await page.waitForFunction(() => window.__collab.controllers.length > 0)
      }
      const scroller = () => page.evaluate(() => {
        const heading = [...document.querySelectorAll('h2')].find((node) => node.textContent?.trim() === 'Forecast')
        let node = heading?.parentElement
        while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement
        return { scrollTop: node?.scrollTop ?? 0, headingTop: heading?.getBoundingClientRect().top ?? -1 }
      })
      try {
        // ── 1. Solo ──────────────────────────────────────────────────────────
        await openDocument()
        await page.waitForTimeout(300)
        assert.equal(await strip.count(), 0, 'solo: no strip')
        assert.equal(await marks.count(), 0, 'solo: no marks')
        await shot('reader-solo')
        const joins = posts.filter((post) => post.reason === 'join')
        assert.ok(joins.length >= 1, 'the pane joined on open')
        assert.equal(joins[0].location.mode, 'viewing')

        // ── 2. One other, viewing the whole document ─────────────────────────
        await feed(page, presence([doc({ clientId: 'dana-1', person: dana, mode: 'viewing' })]))
        await tiles.first().waitFor()
        assert.equal(await tiles.count(), 1)
        assert.equal(await tiles.first().getAttribute('aria-label'), 'Dana Rivera · viewing')
        assert.equal(await marks.count(), 0, 'a whole-document viewer draws no bar')
        await shot('reader-one-viewing')

        // ── 3. Three others including an agent, one idle ─────────────────────
        await feed(page, presence([
          doc({ clientId: 'dana-1', person: dana, mode: 'editing', anchor: section('Pricing') }),
          doc({ clientId: 'run-1', agent, actingFor: dana, mode: 'writing', anchor: section('Forecast') }),
          doc({ clientId: 'sam-1', person: sam, mode: 'idle' }),
        ]))
        await until('three tiles', async () => (await tiles.count()) === 3)
        await until('two bars', async () => (await marks.count()) === 2)
        assert.equal(await page.locator('[data-testid="collab-presence-tile"][data-idle="true"]:visible').count(), 1, 'Sam is muted')
        const labels = await tiles.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
        assert.deepEqual(labels, ['Sam Okafor · idle', 'Forecast Assistant · writing in “Forecast”', 'Dana Rivera · editing “Pricing”'], 'newest first')
        const barLabels = await marks.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('title')))
        assert.deepEqual(barLabels.sort(), ['Dana Rivera — editing “Pricing”', 'Forecast Assistant — writing in “Forecast”'])
        await shot('reader-three')
        if (!phone) {
          await tiles.last().hover()
          await popover.waitFor()
          const text = await popover.innerText()
          assert.match(text, /Dana Rivera · person/)
          assert.match(text, /editing “Pricing”/)
          assert.match(text, /Go to Dana Rivera/)
          await shot('reader-popover-person')
          await page.mouse.move(5, 5)
          await until('popover closed', async () => (await popover.count()) === 0)
          await tiles.nth(1).hover()
          await popover.waitFor()
          const agentText = await popover.innerText()
          assert.match(agentText, /Forecast Assistant · agent/)
          assert.match(agentText, /writing in “Forecast”/)
          assert.match(agentText, /for Dana Rivera/)
          await shot('reader-popover-agent')
          await page.mouse.move(5, 5)
          await until('popover closed', async () => (await popover.count()) === 0)
          // Hovering a bar shows the flag.
          await marks.first().hover()
          await shot('reader-bar-flag')
          await page.mouse.move(5, 5)
        } else {
          await tiles.last().tap()
          await popover.waitFor()
          assert.match(await popover.innerText(), /Dana Rivera · person[\s\S]*editing “Pricing”/)
          await shot('reader-popover-press')
          await page.keyboard.press('Escape')
          await until('popover closed', async () => (await popover.count()) === 0)
        }

        // ── 4. Go to: press a tile scrolls to the section and flashes its bar ─
        const before = await scroller()
        await page.evaluate(() => {
          window.__flashes = 0
          const observer = new MutationObserver((changes) => {
            for (const change of changes) if (change.target.getAttribute('data-flash') === 'true') window.__flashes++
          })
          observer.observe(document.body, { attributes: true, attributeFilter: ['data-flash'], subtree: true })
        })
        if (phone) {
          await tiles.nth(1).tap()
          await popover.waitFor()
          await popover.getByRole('button', { name: 'Go to Forecast Assistant' }).tap()
        } else {
          await tiles.nth(1).click()
        }
        await until('the Forecast heading to lead the viewport', async () => {
          const now = await scroller()
          return now.scrollTop > before.scrollTop && now.headingTop < 260 ? now : null
        })
        assert.ok(await page.evaluate(() => window.__flashes) >= 1, 'the bar flashed once')
        await shot('reader-go-to')

        // ── 5. Seven others: five tiles and +2 ───────────────────────────────
        await feed(page, presence([
          ...others.map((who, index) => doc({ clientId: `${who.id}-1`, person: who, mode: 'viewing', anchor: section(index % 2 ? 'Risks' : 'Notes') })),
          doc({ clientId: 'mira-1', person: mira, mode: 'viewing', anchor: section('Appendix') }),
        ]))
        await until('capped tiles', async () => (await tiles.count()) === (phone ? 3 : 5))
        const more = page.locator('[data-testid="collab-presence-more"]:visible')
        assert.equal(await more.innerText(), phone ? '+5' : '+3')
        assert.equal(await marks.count(), 6, 'Mira is on a heading this copy does not have: tile, no bar')
        await shot('reader-seven')
        if (phone) await more.tap()
        else await more.click()
        await popover.waitFor()
        assert.equal(await popover.getByTestId('collab-presence-participant').count(), 8)
        await shot('reader-seven-popover')
        await page.keyboard.press('Escape')
        await until('popover closed', async () => (await popover.count()) === 0)
        await feed(page, [...others.map((who) => leave(`${who.id}-1`, userKey(who))), leave('mira-1', userKey(mira)),
          leave('sam-1', userKey(sam)), leave('run-1', `agent:${agent.id}`)])
        await until('one tile left', async () => (await tiles.count()) === 1)

        // ── 6. The same person in two tabs ───────────────────────────────────
        await feed(page, presence([doc({ clientId: 'dana-2', person: dana, mode: 'editing', anchor: section('Forecast') })]))
        await page.waitForTimeout(200)
        assert.equal(await tiles.count(), 1, 'two tabs, one tile')
        assert.equal(await marks.count(), 1, 'the newest tab\'s section')
        assert.equal(await tiles.first().getAttribute('aria-label'), 'Dana Rivera · editing “Forecast”')
        if (phone) await tiles.first().tap()
        else await tiles.first().hover()
        await popover.waitFor()
        assert.match(await popover.innerText(), /2 tabs/)
        await shot('reader-two-tabs')
        await page.keyboard.press('Escape')
        await until('popover closed', async () => (await popover.count()) === 0)

        // ── 7. Own anchor: scrolling the reader announces the leading section ─
        await page.evaluate(() => {
          const heading = [...document.querySelectorAll('h2')].find((node) => node.textContent?.trim() === 'Risks')
          heading?.scrollIntoView({ block: 'start' })
        })
        await until('a move naming Risks', async () => posts.some((post) =>
          post.reason === 'move' && post.location.anchor?.headingText === 'Risks' && post.location.mode === 'viewing'))

        // ── 8. Lane down: tiles stay, then the one line ──────────────────────
        await feed(page, [leave('dana-1', userKey(dana)), leave('dana-2', userKey(dana))])
        await until('no tiles', async () => (await tiles.count()) === 0)
        await dropLanes(page, { down: true })
        await page.locator('[data-testid="collab-presence-paused"]:visible').waitFor()
        assert.equal(await page.locator('[data-testid="collab-presence-paused"]:visible').innerText(), 'Live updates paused')
        await shot('reader-paused')
        await dropLanes(page, { down: false })
        await until('the lane back', async () => (await page.locator('[data-testid="collab-presence-paused"]:visible').count()) === 0, 30_000)

        // ── 9. The editor: strip after SaveStatus, bars over the editor's DOM ─
        await page.getByRole('button', { name: 'Edit document', exact: true }).click()
        await page.getByRole('textbox', { name: 'Document body' }).waitFor()
        await page.waitForFunction(() => window.__collab.controllers.length > 0)
        await feed(page, presence([
          doc({ clientId: 'dana-1', person: dana, mode: 'editing', anchor: section('Pricing') }),
          doc({ clientId: 'run-1', agent, actingFor: dana, mode: 'writing', anchor: section('Notes') }),
        ]))
        // On a phone the reader stays mounted beneath the editor, so the
        // editor's own header and canvas are the ones counted.
        const editorTiles = strip.last().locator('[data-testid="collab-presence-tile"]')
        const editorMarks = page.locator('.kb-editor-body [data-testid="collab-presence-mark"]')
        await until('two tiles in the editor', async () => (await editorTiles.count()) === 2)
        await until('two bars in the editor', async () => (await editorMarks.count()) === 2)
        // Placing the caret under Forecast announces `editing “Forecast”`.
        await page.getByRole('heading', { name: 'Forecast' }).first().click()
        await page.keyboard.press('End')
        await page.keyboard.press('ArrowDown')
        await until('an editing move naming Forecast', async () => posts.some((post) =>
          post.reason === 'move' && post.location.mode === 'editing' && post.location.anchor?.headingText === 'Forecast'))
        await shot('editor-two')

        // ── 10. A markdown file node is a document surface too ───────────────
        await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?pageId=${fileNodeId}&view=tree`)
        await page.getByTestId('markdown-file-preview').waitFor()
        await page.waitForFunction(() => window.__collab.controllers.length > 0)
        await feed(page, presence([
          frame({ resourceId: fileNodeId, clientId: 'dana-1', person: dana, mode: 'viewing', anchor: section('Pricing') }),
          frame({ resourceId: fileNodeId, clientId: 'run-1', agent, actingFor: dana, mode: 'writing', anchor: section('Forecast') }),
        ]))
        await until('two tiles on the file node', async () => (await tiles.count()) === 2)
        await until('two bars in the file preview', async () =>
          (await page.locator('[data-testid="markdown-file-preview"] [data-testid="collab-presence-mark"]').count()) === 2)
        await shot('file-node-two')

        // ── 11. Spreadsheet on the same layer ────────────────────────────────
        await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?pageId=${sheetId}&view=tree`)
        await page.getByTestId('spreadsheet-pane').waitFor()
        await page.locator('.ic-worksheet-sheet-container').waitFor()
        await page.waitForFunction(() => window.__collab.controllers.length > 0)
        await feed(page, presence([
          frame({ resourceId: sheetId, clientId: 'dana-1', person: dana, mode: 'viewing', anchor: cells(4, 2) }),
          frame({ resourceId: sheetId, clientId: 'run-1', agent, actingFor: dana, mode: 'reading', anchor: cells(7, 1) }),
        ]))
        await until('two tiles on the sheet', async () => (await tiles.count()) === 2)
        assert.equal(await tiles.last().getAttribute('aria-label'), 'Dana Rivera · viewing Sheet1, B4')
        await until('two rectangles', async () => (await page.getByTestId('spreadsheet-peer-range').count()) === 2)
        const tags = await page.getByTestId('spreadsheet-peer-tag').allInnerTexts()
        assert.ok(tags.some((text) => text.includes('⌬') && text.includes('Forecast Assistant')), tags.join(' | '))
        await shot('spreadsheet-two')

        assert.deepEqual(errors, [])
        results.push({ tag, passed: true, posts: posts.length })
        console.log(`collab-presence: ${tag} passed`)
      } catch (error) {
        await shot('failure').catch(() => undefined)
        await writeFile(resolve(output, `${tag}-failure.json`), JSON.stringify({
          error: String(error), stack: error.stack, errors, posts: posts.slice(-10),
          body: await page.locator('body').innerText().catch(() => ''),
        }, null, 2))
        results.push({ tag, passed: false, error: String(error) })
        console.log(`collab-presence: ${tag} FAILED — ${error}`)
      } finally {
        await context.close()
      }
    }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  const failed = results.filter((result) => !result.passed)
  if (failed.length > 0) throw new Error(`collab-presence: ${failed.map((result) => result.tag).join(', ')} failed`)
  console.log(`collab-presence: ${results.length} context(s) passed; evidence in ${output}`)
} finally {
  await browser.close()
  await stopProcess(server)
}

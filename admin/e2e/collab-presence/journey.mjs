#!/usr/bin/env node
// Collaboration presence, for real: two people in two browsers, a third person
// outside the space, and an agent run through the API's embedded worker
// against a scripted model — one API, one database, nothing stubbed.
//
//   DATABASE_URL=… COLLAB_PRESENCE_EVIDENCE_DIR=/outside/the/checkout \
//     pnpm --filter @nessie/admin test:e2e:collab-presence-journey
//
// The steps are work-split.md §Journey, asserted on what a person reads: the
// strip's tiles, the card's words, the gutter bars and their colours. The
// agent edits a markdown file node, because that is the page kind
// `kb_document_edit` writes; every person-only step runs on a document page.
// Local only, headless, never in CI (docs/testing/collab-presence.md).
import { writeFile, mkdir } from 'node:fs/promises'

import { fallbackAgentBackgroundColor, presenceColorFor } from '@nessie/schemas'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { call, createSpreadsheet } from '../spreadsheets/lib/seed.mjs'
import { gotoCell, focusGrid, openSpreadsheet, peersOnScreen } from '../spreadsheets/lib/grid.mjs'
import {
  contextFor, evidencePath, isFinished, laneStatus, markInfo, marks, openKnowledgePage, popover, postFrame,
  recordPresencePosts, rgb, runInThread, seedJourney, startAgentRun, startModel, tileLabels, tiles, until,
} from './journey-lib.mjs'

const output = process.env.COLLAB_PRESENCE_EVIDENCE_DIR
if (!output) throw new Error('Set COLLAB_PRESENCE_EVIDENCE_DIR outside the checkout')
if (!databaseUrl()) throw new Error('the presence journey requires DATABASE_URL (a fresh migrated database)')
await mkdir(output, { recursive: true })
process.env.NESSIE_RATE_LIMIT_LOGIN_IP_MAX ??= '200'
process.env.NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX ??= '200'

const HOLD_LAST_TURN_MS = 8_000
const timings = []
const log = (line) => console.log(`collab presence journey: ${line}`)
const timed = async (label, work) => {
  const start = Date.now()
  const value = await work()
  timings.push({ label, ms: Date.now() - start })
  log(`${label} (${Date.now() - start} ms)`)
  return value
}
const expectEqual = (label, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}
const expectTrue = (label, value, detail = '') => {
  if (!value) throw new Error(`${label}${detail ? ` — ${detail}` : ''}`)
}

const model = await startModel({ holdLastTurnMs: HOLD_LAST_TURN_MS })
// The embedded worker reads its model endpoint when the API starts.
process.env.NESSIE_MODEL_BASE_URL = model.url
let api = await startApi({ reuseExisting: false })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const pages = {}
const shot = async (name, page, { dark = false } = {}) => {
  await page.waitForTimeout(250)
  await page.screenshot({ animations: 'disabled', path: evidencePath(output, name) })
  if (!dark) return
  // The same moment in the dark theme, without a reload that would rejoin.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
  await page.waitForTimeout(250)
  await page.screenshot({ animations: 'disabled', path: evidencePath(output, `${name}-dark`) })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'nessie' })
}

try {
  const seed = await seedJourney(api)
  const { alex, budgetId, dana, forecastId, mira } = seed
  model.usePage(forecastId)
  log(`seeded ${[dana, alex, mira].map((person) => person.displayName).join(', ')} and ${seed.agent.name}`)
  const danaColor = rgb(presenceColorFor(dana.id))
  const alexColor = rgb(presenceColorFor(alex.id))
  const agentColor = rgb(fallbackAgentBackgroundColor(seed.agent.id))

  const danaContext = await contextFor(browser, dana)
  const a = await danaContext.newPage()
  pages.a = a
  const aPosts = recordPresencePosts(a)
  let alexContext = await contextFor(browser, alex, { phone: true })
  let b = await alexContext.newPage()
  pages.b = b
  // B's clock is Playwright's, so the idle step can move it 61 s at once.
  await b.clock.install()
  const bPosts = recordPresencePosts(b)
  const readerReady = (page) => () => page.getByRole('heading', { name: 'Pricing' }).first().waitFor()
  const joined = (posts, pageId) => () => until(`a join on ${pageId}`, async () =>
    posts.some((frame) => frame?.reason === 'join' && frame.location?.resourceId === pageId), 60_000)
  const labelsOn = (page) => tileLabels(page)
  const noDanaTileOn = async (page, where) => {
    const labels = await labelsOn(page)
    expectTrue(`${where} never shows Dana's own tile`, !labels.some((label) => label.startsWith('Dana Rivera')),
      JSON.stringify(labels))
  }

  // ── 1. Solo ────────────────────────────────────────────────────────────────
  await openKnowledgePage(a, seed, budgetId, readerReady(a))
  await joined(aPosts, budgetId)()
  await a.waitForTimeout(2_000)
  expectEqual('1 solo: no strip', await a.locator('[data-testid="collab-presence-strip"]').count(), 0)
  expectEqual('1 solo: no marks', await marks(a).count(), 0)
  expectEqual('1 solo: the pane joined as viewing', aPosts.find((frame) => frame.reason === 'join')?.location.mode,
    'viewing')
  await shot('01-solo-dana-desktop', a)

  // ── 2. A second person joins ────────────────────────────────────────────
  await openKnowledgePage(b, seed, budgetId, readerReady(b))
  await joined(bPosts, budgetId)()
  await timed('2 Dana sees Alex after his join', () => until('Alex on A', async () =>
    (await labelsOn(a)).some((label) => label === 'Alex Chen · viewing')))
  await until('Dana on B', async () => (await labelsOn(b)).some((label) => label === 'Dana Rivera · viewing'))
  expectEqual('2 one tile on A', (await labelsOn(a)).length, 1)
  expectEqual('2 one tile on B', (await labelsOn(b)).length, 1)
  const ring = await tiles(a).first().evaluate((node) => node.firstElementChild?.style.boxShadow ?? '')
  expectTrue('2 Alex\'s tile is ringed in his presence colour', ring.includes(alexColor), ring)
  await tiles(a).first().hover()
  await popover(a).waitFor()
  const aCard = await popover(a).innerText()
  expectTrue('2 hover card names Alex, person, viewing', /Alex Chen · person/.test(aCard) && /\nviewing\n/.test(`\n${aCard}\n`),
    aCard)
  await shot('02-join-dana-desktop-card', a, { dark: true })
  await a.mouse.move(5, 5)
  await tiles(b).first().tap()
  await popover(b).waitFor()
  const bCard = await popover(b).innerText()
  expectTrue('2 press card names Dana, person, viewing', /Dana Rivera · person/.test(bCard) && /viewing/.test(bCard), bCard)
  await shot('02-join-alex-phone-card', b, { dark: true })
  await b.keyboard.press('Escape')
  await until('B card closed', async () => (await popover(b).count()) === 0)

  // ── 3. Dana moves to Forecast ───────────────────────────────────────────
  await a.evaluate(() => {
    const heading = [...document.querySelectorAll('h2')].find((node) => node.textContent?.trim() === 'Forecast')
    heading?.scrollIntoView({ block: 'start' })
  })
  await timed('3 Alex reads Dana in Forecast', () => until('Dana in Forecast on B', async () =>
    (await labelsOn(b)).includes('Dana Rivera · viewing “Forecast”')))
  const bMarks = await until('Dana\'s bar on B', async () => {
    const info = await markInfo(b)
    return info.length === 1 ? info : null
  })
  expectEqual('3 B\'s bar names Dana in Forecast', bMarks[0].title, 'Dana Rivera — viewing “Forecast”')
  expectEqual('3 the bar is Dana\'s colour', bMarks[0].color, danaColor)
  await shot('03-move-alex-phone', b)

  // ── 4. Alex edits under Pricing ─────────────────────────────────────────
  await b.locator('[data-page-header-action="edit"]:visible').first().tap()
  const editorParagraph = b.locator('[contenteditable="true"] h2:has-text("Pricing") + p').first()
  await editorParagraph.waitFor({ timeout: 60_000 })
  await editorParagraph.tap()
  await timed('4 Dana reads Alex editing Pricing', () => until('Alex editing Pricing on A', async () =>
    (await labelsOn(a)).includes('Alex Chen · editing “Pricing”'), 20_000))
  const aMarks = await until('Alex\'s bar on A', async () => {
    const info = await markInfo(a)
    return info.find((mark) => mark.title === 'Alex Chen — editing “Pricing”') ?? null
  })
  expectEqual('4 the bar beside Pricing is Alex\'s colour', aMarks.color, alexColor)
  await shot('04-edit-dana-desktop', a)
  await shot('04-edit-alex-phone-editor', b)

  // ── 5. The same person twice ────────────────────────────────────────────
  const c = await danaContext.newPage()
  pages.c = c
  const cPosts = recordPresencePosts(c)
  await openKnowledgePage(c, seed, budgetId, readerReady(c))
  await joined(cPosts, budgetId)()
  await until('Alex on C', async () => (await labelsOn(c)).includes('Alex Chen · editing “Pricing”'))
  await c.waitForTimeout(1_500)
  expectEqual('5 C shows only Alex', await labelsOn(c), ['Alex Chen · editing “Pricing”'])
  const danaTiles = (await labelsOn(b)).filter((label) => label.startsWith('Dana Rivera'))
  expectEqual('5 B still shows one Dana tile', danaTiles.length, 1)
  await b.locator('[data-testid="collab-presence-tile"][aria-label^="Dana Rivera"]:visible').tap()
  await popover(b).waitFor()
  expectTrue('5 the card says 2 tabs', /2 tabs/.test(await popover(b).innerText()), await popover(b).innerText())
  await shot('05-two-tabs-alex-phone-card', b)
  await b.keyboard.press('Escape')
  await noDanaTileOn(c, 'C')

  // ── 7. Go to ────────────────────────────────────────────────────────────
  await a.locator('[data-testid="collab-presence-tile"][aria-label^="Alex Chen"]:visible').click()
  await until('Pricing in view on A', async () => a.evaluate(() => {
    const heading = [...document.querySelectorAll('h2')].find((node) => node.textContent?.trim() === 'Pricing')
    const top = heading?.getBoundingClientRect().top ?? -1
    return top >= 0 && top < window.innerHeight / 2
  }))
  await until('Alex\'s bar flashes on A', async () => (await markInfo(a)).some((mark) => mark.flash), 3_000)
  await shot('07-go-to-dana-desktop', a)

  // ── 8. Idle ─────────────────────────────────────────────────────────────
  await b.clock.fastForward(61_000)
  await timed('8 Dana sees Alex idle', () => until('Alex idle on A', async () =>
    (await labelsOn(a)).includes('Alex Chen · idle'), 20_000))
  expectEqual('8 the idle tile is muted',
    await a.locator('[data-testid="collab-presence-tile"][aria-label^="Alex Chen"][data-idle="true"]:visible').count(), 1)
  await shot('08-idle-dana-desktop', a)
  await b.keyboard.press('ArrowRight')
  await until('Alex back to editing on A', async () =>
    (await labelsOn(a)).includes('Alex Chen · editing “Pricing”'), 20_000)

  // ── 6. The agent, on the file node it writes ───────────────────────────
  // After the people steps, because the agent edits a markdown file node and
  // the editing and idle steps need the document page's editor.
  const mdReady = (page) => () => page.getByTestId('markdown-file-preview').getByRole('heading', { name: 'Forecast' })
    .waitFor({ timeout: 120_000 })
  await openKnowledgePage(a, seed, forecastId, mdReady(a))
  await joined(aPosts, forecastId)()
  await openKnowledgePage(b, seed, forecastId, mdReady(b))
  await joined(bPosts, forecastId)()
  await a.evaluate(() => {
    const heading = [...document.querySelectorAll('[data-testid="markdown-file-preview"] h2')]
      .find((node) => node.textContent?.trim() === 'Forecast')
    heading?.scrollIntoView({ block: 'start' })
  })
  await until('Dana in Forecast on B (file node)', async () =>
    (await labelsOn(b)).includes('Dana Rivera · viewing “Forecast”'), 20_000)
  const threadId = await startAgentRun(seed, 'Please update the Q3 forecast growth figure.')
  const agentLabel = 'Forecast Assistant · writing in “Forecast”'
  await timed('6 both see the agent writing', () => until('agent tile on A and B', async () =>
    (await labelsOn(a)).includes(agentLabel) && (await labelsOn(b)).includes(agentLabel), 120_000))
  await a.locator(`[data-testid="collab-presence-tile"][aria-label="${agentLabel}"]:visible`).hover()
  await popover(a).waitFor()
  const agentCard = await popover(a).innerText()
  expectTrue('6 the card names the agent', /Forecast Assistant · agent/.test(agentCard), agentCard)
  expectTrue('6 the card says where it writes', /writing in “Forecast”/.test(agentCard), agentCard)
  expectTrue('6 the card says whom it acts for', /for Dana Rivera/.test(agentCard), agentCard)
  await shot('06-agent-dana-desktop-card', a, { dark: true })
  await a.mouse.move(5, 5)
  const agentMark = (await markInfo(a)).find((mark) => mark.title === 'Forecast Assistant — writing in “Forecast”')
  expectTrue('6 a bar beside Forecast for the agent', Boolean(agentMark), JSON.stringify(await markInfo(a)))
  expectEqual('6 the bar is the agent\'s avatar colour', agentMark.color, agentColor)
  await b.locator(`[data-testid="collab-presence-tile"][aria-label="${agentLabel}"]:visible`).tap()
  await popover(b).waitFor()
  expectTrue('6 B\'s card says for Dana Rivera', /for Dana Rivera/.test(await popover(b).innerText()))
  await shot('06-agent-alex-phone-card', b)
  await b.keyboard.press('Escape')
  const run = await until('the run to end', async () => {
    const current = await runInThread(threadId)
    return isFinished(current) ? current : null
  }, 120_000)
  const ended = Date.now()
  expectEqual('6 the run completed', run.status, 'completed')
  await until('the agent tile gone on A', async () => !(await labelsOn(a)).some((label) =>
    label.startsWith('Forecast Assistant')), 10_000)
  timings.push({ label: '6 agent tile gone after the run ended', ms: Date.now() - ended })
  log(`6 agent tile gone ${Date.now() - ended} ms after the run's terminal status was read`)
  const toolAnswer = model.requests.flat().find((message) => message.role === 'tool'
    && /\(person\)/.test(String(message.content ?? '')))?.content ?? ''
  expectTrue('6 kb_page_presence names Dana in Forecast',
    String(toolAnswer).includes('Dana Rivera (person) — viewing “Forecast”'), String(toolAnswer))
  expectTrue('6 kb_page_presence names Alex', String(toolAnswer).includes('Alex Chen (person) — viewing'),
    String(toolAnswer))
  await shot('06-agent-gone-dana-desktop', a)

  // ── 9. Leave ────────────────────────────────────────────────────────────
  await alexContext.close()
  const closed = Date.now()
  await until('Alex gone on A', async () => !(await labelsOn(a)).some((label) => label.startsWith('Alex Chen')), 10_000)
  timings.push({ label: '9 Alex gone after his browser closed', ms: Date.now() - closed })
  log(`9 Alex gone ${Date.now() - closed} ms after his context closed`)
  await c.close()
  await a.waitForTimeout(1_500)
  await noDanaTileOn(a, 'A after C closed')
  expectEqual('9 A alone draws nothing', await a.locator('[data-testid="collab-presence-strip"]').count(), 0)

  // ── 10. Lane down ───────────────────────────────────────────────────────
  await stopProcess(api)
  const down = Date.now()
  await until('A paused', async () => (await a.getByTestId('collab-presence-paused').count()) === 1, 60_000)
  timings.push({ label: '10 paused shown after the API stopped', ms: Date.now() - down })
  expectEqual('10 no tiles while paused', (await labelsOn(a)).length, 0)
  await shot('10-paused-dana-desktop', a, { dark: true })
  api = await startApi({ reuseExisting: false })
  alexContext = await contextFor(browser, alex, { phone: true })
  b = await alexContext.newPage()
  pages.b = b
  const reopened = Date.now()
  await openKnowledgePage(b, seed, forecastId, mdReady(b))
  await timed('10 A rejoined and shows Alex', () => until('Alex on A after the restart', async () =>
    (await labelsOn(a)).some((label) => label.startsWith('Alex Chen')), 120_000))
  log(`10 Alex back on A ${Date.now() - reopened} ms after B reopened`)
  expectEqual('10 the paused line is gone', await a.getByTestId('collab-presence-paused').count(), 0)

  // ── 11. Authorisation ───────────────────────────────────────────────────
  await openKnowledgePage(a, seed, budgetId, readerReady(a))
  await joined(aPosts, budgetId)()
  expectEqual('11 Mira is refused the lane', await laneStatus(budgetId, mira.token), 404)
  const miraContext = await contextFor(browser, mira)
  const m = await miraContext.newPage()
  pages.m = m
  await m.goto(`${ADMIN_URL}/knowledge-base/spaces/${seed.spaceId}?pageId=${budgetId}`)
  await m.waitForTimeout(5_000)
  expectEqual('11 Mira sees no strip', await m.locator('[data-testid="collab-presence-strip"]').count(), 0)
  expectTrue('11 A never shows Mira', !(await labelsOn(a)).some((label) => label.startsWith('Mira')))
  await shot('11-refused-mira-desktop', m)
  await call(`/api/knowledge-base/pages/${budgetId}/shares`, {
    body: { access: 'view', granteeUserId: mira.id }, method: 'POST', token: seed.ownerToken,
  })
  expectEqual('11 the view share opens the lane', await laneStatus(budgetId, mira.token), 200)
  await m.reload()
  await m.getByRole('heading', { name: 'Pricing' }).first().waitFor({ timeout: 120_000 })
  await until('Mira sees Dana', async () => (await labelsOn(m)).some((label) => label.startsWith('Dana Rivera')), 20_000)
  await until('A sees Mira viewing', async () => (await labelsOn(a)).some((label) =>
    label.startsWith('Mira Patel · viewing')), 20_000)
  await shot('11-view-share-mira-desktop', m)
  await shot('11-view-share-dana-desktop', a)
  const refused = await postFrame(budgetId, mira.token, { mode: 'editing' })
  expectEqual('11 a view share cannot say editing', refused.status, 400)
  await a.waitForTimeout(1_500)
  expectTrue('11 Mira never shows as editing', !(await labelsOn(a)).some((label) => label.startsWith('Mira Patel · editing')))
  await miraContext.close()

  // ── 12. The spreadsheet on the same layer ───────────────────────────────
  const sheet = await createSpreadsheet({ spaceId: seed.spaceId, title: 'Q3 numbers', token: seed.ownerToken })
  await openSpreadsheet(a, { pageId: sheet.id, spaceId: seed.spaceId })
  await openSpreadsheet(b, { pageId: sheet.id, spaceId: seed.spaceId })
  await focusGrid(a)
  await gotoCell(a, 'B2')
  await until('Dana at B2 on B', async () => (await labelsOn(b)).includes('Dana Rivera · viewing Sheet1, B2'), 20_000)
  expectEqual('12 the same strip component', await b.locator('[data-testid="collab-presence-strip"]:visible').count(), 1)
  const overlay = await until('the overlay draws Dana', async () => {
    const peers = await peersOnScreen(b)
    return peers.tags.some((tag) => tag.includes('Dana')) ? peers : null
  })
  expectTrue('12 the overlay draws a rectangle', overlay.ranges.length > 0, JSON.stringify(overlay))
  await shot('12-spreadsheet-alex-phone', b)
  await shot('12-spreadsheet-dana-desktop', a)

  log('every step passed')
  for (const { label, ms } of timings) log(`  ${label}: ${ms} ms`)
  await writeFile(`${output}/timings.json`, JSON.stringify(timings, null, 2))
} catch (error) {
  for (const [who, page] of Object.entries(pages)) {
    if (page.isClosed()) continue
    try {
      await page.screenshot({ path: evidencePath(output, `failure-${who}`) })
      await writeFile(`${output}/failure-${who}.json`, JSON.stringify({
        body: (await page.locator('body').innerText()).slice(0, 4000),
        tiles: await tileLabels(page),
        marks: await markInfo(page),
      }, null, 2))
    } catch { /* the page may be mid-navigation */ }
  }
  console.error(`collab presence journey FAILED: ${error.stack ?? error}`)
  console.error(`--- api output ---\n${api?.output?.().slice(-3000) ?? ''}`)
  process.exitCode = 1
} finally {
  await browser.close()
  await stopProcess(admin)
  await stopProcess(api)
  await model.close()
}

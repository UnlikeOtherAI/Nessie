import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * A conversation's Files tab, headless, at 2000, 1280 and 390 px
 * (docs/testing/conversation-files.md): a grid of tiles, an image drawn as an
 * image and any other file as a glyph, a tile opening the shared viewer, the
 * pager, the empty and failed states, and the link to an agent's documents.
 *
 * `--capture-only` takes the same shots and asserts nothing, so the states can
 * be photographed on a revision that predates the grid. Shots go to
 * `NESSIE_CONVERSATION_FILES_EVIDENCE_DIR`, never into the checkout.
 */

const captureOnly = process.argv.includes('--capture-only')
const prefix = process.env.NESSIE_CONVERSATION_FILES_SHOT_PREFIX ?? ''
const output = process.env.NESSIE_CONVERSATION_FILES_EVIDENCE_DIR
  || resolve(homedir(), '.local/share/nessie/testing/conversation-files', new Date().toISOString().replaceAll(/[:.]/g, '-'))
await mkdir(output, { recursive: true })

const AGENT_SPACE = '62000000-0000-4000-8000-000000000007'
// The window Ondrej drew the grid for leaves about 1,590 px beside the menus.
const VIEWPORTS = [
  { columns: [7, 11], name: 'wide', options: { locale: 'en-GB', viewport: { height: 1035, width: 1590 } }, width: 2000 },
  { columns: [4, 9], name: 'desktop', options: { locale: 'en-GB', viewport: { height: 800, width: 1280 } }, width: 1280 },
  { columns: [2, 2], name: 'phone', width: 390,
    options: { hasTouch: true, isMobile: true, locale: 'en-GB', viewport: { height: 844, width: 390 } } },
]
const THEMES = ['nebula', 'midnight']

const panel = (page) => page.getByTestId('channel-files-panel')
const tiles = (page) => page.getByTestId('channel-file-tile')
const tile = (page, name) => page.getByRole('button', { name: `View ${name},` })
const viewer = (page) => page.getByTestId('attachment-viewer')
const documentsLink = (page) => page.getByTestId('channel-files-agent-documents')
const state = (page) => page.evaluate(() => window.__conversationFilesFixture)

const open = async (browser, options, query) => {
  const context = await browser.newContext(options)
  // Nothing leaves for a real API: the session and the bytes are the fixture's.
  await context.route('**/api/**', (route) => route.fulfill({
    body: '{"error":{"message":"not in fixture"}}', contentType: 'application/json',
    status: new URL(route.request().url()).pathname === '/api/auth/me' ? 401 : 404,
  }))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  // A cold dev server transforms the whole fixture graph on the first page.
  await page.goto(`${ADMIN_URL}/e2e/conversation-files/index.html?${query}`, { timeout: 600_000 })
  await page.locator('[data-ready="true"]').waitFor({ timeout: 300_000 })
  await panel(page).waitFor()
  return { context, errors, page }
}

const settle = async (page) => {
  await page.waitForFunction(() => document.getAnimations().every((animation) =>
    animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity))
  await page.waitForTimeout(200)
}
const shoot = async (page, name, viewport, theme) => {
  await settle(page)
  const tone = theme === 'midnight' ? 'dark' : 'light'
  await page.screenshot({ path: resolve(output, `${prefix}${name}-${tone}-${viewport.width}.png`) })
}
const noSidewaysScroll = async (page, label) => {
  const { inner, scroll } = await page.evaluate(() => ({
    inner: window.innerWidth, scroll: document.documentElement.scrollWidth,
  }))
  assert.ok(scroll <= inner, `${label}: the page scrolls sideways (${scroll} > ${inner})`)
}
/** How many tiles stand in the first row. */
const columnsOf = (page) => tiles(page).evaluateAll((nodes) => {
  const top = nodes[0]?.getBoundingClientRect().top
  return nodes.filter((node) => node.getBoundingClientRect().top === top).length
})
const imagesDrawn = (page) => page.waitForFunction(() => {
  const visible = [...document.querySelectorAll('[data-testid="channel-file-tile"]')].filter((node) => {
    const box = node.getBoundingClientRect()
    return box.bottom > 0 && box.top < window.innerHeight
  })
  return visible.length > 0 && visible.every((node) => node.dataset.preview !== 'image'
    || node.querySelector('img')?.naturalWidth > 0)
})

const scenarios = {
  files: async (page, label, viewport) => {
    await tiles(page).first().waitFor()
    assert.equal(await tiles(page).count(), 18, `${label}: every file is a tile`)
    const columns = await columnsOf(page)
    assert.ok(columns >= viewport.columns[0] && columns <= viewport.columns[1],
      `${label}: ${columns} tiles in a row, expected ${viewport.columns.join(' to ')}`)
    await imagesDrawn(page)

    const picture = tile(page, 'harbour-at-dawn.jpg')
    assert.equal(await picture.getAttribute('data-preview'), 'image', `${label}: an image is drawn as itself`)
    assert.equal((await picture.getAttribute('title')).split('\n')[0], 'harbour-at-dawn.jpg', `${label}: the full name on hover`)
    const report = tile(page, 'Q3 delivery report.pdf')
    assert.equal(await report.getAttribute('data-preview'), 'glyph', `${label}: any other file is a glyph`)
    assert.equal(await report.locator('img').count(), 0)
    assert.equal(await report.locator('svg').count(), 1)

    // The source remains visible with a long name.
    const long = tile(page, 'launch-plan-final-v3-with-comments-from-everyone.docx')
    const nameHeight = await long.getByText('launch-plan-final-v3-with-comments-from-everyone.docx', { exact: true }).evaluate((node) => node.getBoundingClientRect().height)
    assert.ok(nameHeight <= 43, `${label}: a filename is at most two lines (${nameHeight}px)`)
    await long.getByText('Launch review · Scout', { exact: true }).waitFor()
    await long.locator('time').waitFor()

    await page.getByText('Files from all your conversations with Scout, newest first.', { exact: true }).waitFor()
    assert.equal(await page.locator('.admin-button-primary').count(), 0, `${label}: nothing shouts`)
    assert.equal(await page.getByText('File browsing isn’t available yet').count(), 0)

    // An image and another file open in the one shared viewer.
    await picture.click()
    await viewer(page).getByRole('heading', { name: 'harbour-at-dawn.jpg' }).waitFor()
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="attachment-viewer-body"] img')?.naturalWidth > 0)
    await viewer(page).getByRole('button', { name: 'Close preview', exact: true }).click()
    await viewer(page).waitFor({ state: 'detached' })

    const notes = tile(page, 'meeting-notes.md')
    await notes.focus()
    await page.keyboard.press('Enter')
    await viewer(page).getByText('Demo contents of meeting-notes.md.').waitFor()
    await page.keyboard.press('Escape')
    await viewer(page).waitFor({ state: 'detached' })

    // The way to the agent's documents is a link, and it arrives.
    const link = documentsLink(page)
    assert.equal((await link.innerText()).trim(), 'Scout’s documents')
    assert.equal(await link.evaluate((node) => node.tagName), 'A')
    await link.click()
    await page.getByTestId('arrived').waitFor()
    assert.equal((await state(page)).location, `/knowledge-base/spaces/${AGENT_SPACE}`)
  },
  named: async (page, label) => {
    const next = page.getByRole('button', { name: 'Next page', exact: true })
    const other = tile(page, 'Q3 delivery report-2.pdf')
    await other.waitFor()
    await next.click()
    await tile(page, 'harbour-at-dawn-109.jpg').waitFor()
    await page.getByText('This chat', { exact: true }).click()
    await tile(page, 'harbour-at-dawn-1.jpg').waitFor()
    assert.equal(await other.count(), 0, label)
    assert.equal(await tiles(page).count(), 100, label)
    await next.click()
    await tile(page, 'whiteboard-sketch-201.png').waitFor()
    assert.equal(await tiles(page).count(), 15, label)
    assert.equal(await page.getByText('Research · Scout').count(), 0, label)
    await page.getByText('All chats', { exact: true }).click()
    await other.waitFor()
    await page.getByText('Page 1', { exact: true }).waitFor()
    assert.equal(await tiles(page).count(), 100, label)
  },
  paged: async (page, label, viewport) => {
    await tiles(page).first().waitFor()
    assert.equal(await tiles(page).count(), 100, `${label}: the first page is the server's largest`)
    await imagesDrawn(page)
    if (viewport.name !== 'wide') {
      // Pictures below the fold wait until they are scrolled to.
      const thumbnails = (await state(page)).bytes.filter((path) => path.endsWith('/thumbnail')).length
      assert.ok(thumbnails < 39, `${label}: ${thumbnails} of 39 pictures fetched before any scrolling`)
    }
    assert.equal(await page.getByLabel('Items per page').count(), 0, `${label}: the grid has one page size`)
    await page.getByText('Page 1', { exact: true }).waitFor()
    const next = page.getByRole('button', { name: 'Next page', exact: true })
    await next.scrollIntoViewIfNeeded()
    await next.click()
    await tile(page, 'harbour-at-dawn-109.jpg').waitFor()
    assert.equal(await tiles(page).count(), 100)
    const scrolled = await page.getByTestId('channel-content-scroll').evaluate((node) => node.scrollTop)
    assert.ok(scrolled < 8, `${label}: a new page starts at its first tile (scrolled ${scrolled}px)`)
    await next.click()
    await tile(page, 'harbour-at-dawn-217.jpg').waitFor()
    await page.getByText('Page 3', { exact: true }).waitFor()
    assert.equal(await tiles(page).count(), 30, `${label}: the last page holds what is left`)
    assert.ok(await next.isDisabled(), `${label}: nothing follows the last page`)
    await page.getByRole('button', { name: 'Previous page', exact: true }).click()
    await tile(page, 'harbour-at-dawn-109.jpg').waitFor()
    assert.ok((await state(page)).reads.some((path) => path.includes('limit=100') && path.includes('cursor=fixture')),
      `${label}: each page is its own read`)
  },
  'page-error': async (page, label) => {
    const next = page.getByRole('button', { name: 'Next page' })
    const previous = page.getByRole('button', { name: 'Previous page' })
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await next.click()
    await retry.waitFor()
    assert.equal(await tiles(page).count(), 0)
    assert.ok(await next.isDisabled(), label)
    await previous.click()
    await tile(page, 'harbour-at-dawn-1.jpg').waitFor()
    await next.click()
    await retry.click()
    await tile(page, 'harbour-at-dawn-109.jpg').waitFor()
    assert.equal((await state(page)).failures, 2, label)
    assert.equal(await retry.count(), 0)
    await next.click()
    await tile(page, 'harbour-at-dawn-217.jpg').waitFor()
  },
  filtered: async (page, label) => {
    await page.getByRole('button', { name: 'Next page' }).waitFor()
    await page.getByText('There are no files to show on this page.').waitFor()
    assert.equal(await tiles(page).count(), 0, label)
    assert.equal(await page.getByText('You and Scout haven’t sent each other any files yet.').count(), 0)
    await page.getByRole('button', { name: 'Next page' }).click()
    await tile(page, 'harbour-at-dawn-109.jpg').waitFor()
  },
  empty: async (page, label) => {
    await page.getByText('You and Scout haven’t sent each other any files yet.', { exact: true }).waitFor()
    assert.equal(await tiles(page).count(), 0)
    assert.equal(await documentsLink(page).count(), 1, `${label}: the documents are still one press away`)
    assert.equal(await page.getByRole('button', { name: 'View messages' }).count(), 0)
    assert.equal(await page.locator('.admin-button-primary').count(), 0)
  },
  assistant: async (page, label) => {
    await tiles(page).first().waitFor()
    await page.getByText('Files from all your conversations with Personal Assistant, newest first.',
      { exact: true }).waitFor()
    assert.equal(await documentsLink(page).count(), 0, `${label}: a built-in agent has no documents to link to`)
    assert.ok(!(await state(page)).reads.some((path) => path.endsWith('/docs')),
      `${label}: its documents are not asked for either`)
    await tile(page, 'whiteboard-sketch.png').click()
    const save = viewer(page).getByRole('button', { name: 'Save to Docs', exact: true })
    await save.click()
    const picker = page.getByRole('dialog', { name: 'Choose a Docs folder', exact: true })
    await picker.getByRole('button', { name: 'Expand My Documents', exact: true }).click()
    await picker.getByRole('button', { name: 'Conversation notes', exact: true }).click()
    await picker.getByText('Anyone who can read this folder can open the copy.', { exact: true }).waitFor()
    await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
    await save.click()
    await picker.getByRole('button', { name: 'Save here', exact: true }).click()
    await viewer(page).getByRole('button', { name: 'Open saved copy', exact: true }).click()
    await page.getByTestId('arrived').waitFor()
    assert.match((await state(page)).location, /^\/knowledge-base\/spaces\/[^?]+\?pageId=/)
    await viewer(page).waitFor({ state: 'detached' })
  },
  channel: async (page, label) => {
    await tiles(page).first().waitFor()
    await page.getByText('Files from all conversations you can read here, newest first.', { exact: true }).waitFor()
    assert.equal(await documentsLink(page).count(), 0, `${label}: a channel is not one agent's`)
    await tiles(page).first().click()
    await viewer(page).getByRole('button', { name: 'Go to message' }).click()
    await page.getByTestId('arrived').waitFor()
    assert.match((await state(page)).location, /\/threads\/[^/]+\/replies\/[^?]+\?message=.+5000$/)
  },
  'no-access': async (page, label) => {
    await tiles(page).first().waitFor()
    await page.waitForFunction(() => window.__conversationFilesFixture.reads.some((path) => path.endsWith('/docs')))
    await page.waitForTimeout(300)
    assert.equal(await documentsLink(page).count(), 0, `${label}: no link that would arrive at a refusal`)
  },
  error: async (page, label) => {
    await page.getByText('The files could not be loaded.').waitFor()
    assert.equal(await tiles(page).count(), 0)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await tiles(page).first().waitFor()
    assert.equal(await tiles(page).count(), 18, `${label}: Retry reads again`)
  },
}

// A fresh server from this checkout by default, so the run proves this
// checkout's code. `NESSIE_CONVERSATION_FILES_REUSE_SERVER=1` adopts one
// already on the port, for repeated runs against a server it started.
const server = await startAdmin({ reuseExisting: process.env.NESSIE_CONVERSATION_FILES_REUSE_SERVER === '1' })
let browser
try {
  browser = await launchBrowser()
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const [name, check] of Object.entries(scenarios)) {
        // Dark is a second look at the same states, not a second set of checks.
        if (theme === 'midnight' && !['files', 'empty', 'paged'].includes(name)) continue
        const label = `${name} ${viewport.name} ${theme}`
        const { context, errors, page } = await open(browser, viewport.options, `scenario=${name}&theme=${theme}`)
        try {
          if (captureOnly || theme === 'midnight') {
            await page.waitForLoadState('networkidle')
            if (!captureOnly && name !== 'empty') await imagesDrawn(page)
            await shoot(page, name, viewport, theme)
          } else {
            if (!['error', 'filtered'].includes(name)) {
              await (name === 'empty' ? panel(page) : tiles(page).first()).waitFor()
              if (name !== 'empty') await imagesDrawn(page)
              await shoot(page, name, viewport, theme)
            }
            await check(page, label, viewport)
            if (name === 'error') await shoot(page, name, viewport, theme)
            await noSidewaysScroll(page, label)
            assert.deepEqual(errors, [], label)
            console.log(`${label}: passed`)
          }
        } catch (error) {
          await page.screenshot({ path: resolve(output, `${prefix}${name}-${viewport.name}-${theme}-failure.png`) })
          throw error
        } finally { await context.close() }
      }
    }
  }
  console.log(`conversation files: ${captureOnly ? 'captured' : 'passed'}; shots in ${output}`)
} finally {
  await browser?.close()
  await stopProcess(server)
}

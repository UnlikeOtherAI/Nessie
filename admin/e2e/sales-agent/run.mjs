#!/usr/bin/env node
// The sales agent's admin screens (docs/plans/2026-11-16-sales-agent-in-app.md)
// in a real browser over fixtures, at 1280 and 390 px, in English, and the
// screens with the longest words in Czech and German: a hired Sales
// Director's "Getting started" list, an agent's Clients channels on its
// Access tab, a Clients channel's Agents section with its instructions and
// the hire doorway, a website chat's "Who answers" step, the Outbox for a
// reader who cannot change it, a conversation's customer-run records, and the
// bell's customer-run alerts. The Agent Store's "Provided by Nessie" shelf is
// photographed by the Agent Store suite's `provided` step. No API, no
// database. Screenshots go to SALES_AGENT_SHOTS_DIR as
// <viewport>-<screen>-<state>[-<locale>].png; `SALES_AGENT_PARTS` runs a subset
// (`pages`, `clients`, `website`, `locales`).
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { createHarness } from '../comms/meta-harness.mjs'
import { startAdmin } from '../connected-mail/servers.mjs'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import {
  installSalesRoutes, salesState, walkAlerts, walkChannelAgents, walkConversationRecords, walkWebsiteChat,
} from './clients.mjs'
import { openFixtureContext, walkAgentPage, walkOutbox } from './fixture-pages.mjs'

const shots = process.env.SALES_AGENT_SHOTS_DIR || join(REPO_ROOT, 'e2e', 'screenshots', 'sales-agent')
const parts = process.env.SALES_AGENT_PARTS?.split(',').map((part) => part.trim()).filter(Boolean)
const runs = (part) => !parts || parts.includes(part)
const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
}

const clientsPass = async (browser, viewport, locale, walk) => {
  const harness = await createHarness(browser, { ...VIEWPORTS[viewport], locale, shots, viewport })
  try {
    await walk(harness)
    await harness.close()
  } catch (error) {
    await harness.page.screenshot({ path: join(shots, `FAILED-${viewport}-${locale}.png`), fullPage: true })
      .catch(() => {})
    process.stderr.write(`${viewport} ${locale} errors so far:\n${harness.errors.join('\n')}\n`)
    throw error
  }
  process.stdout.write(`  clients ${viewport} ${locale} passed\n`)
}

const pagesPass = async (browser, viewport, locale, walk) => {
  const context = await openFixtureContext(browser, { ...VIEWPORTS[viewport], locale })
  try {
    await walk(context, { label: viewport, locale, shots })
  } catch (error) {
    for (const [index, page] of context.pages().entries()) {
      await page.screenshot({ path: join(shots, `FAILED-pages-${viewport}-${locale}-${index}.png`) }).catch(() => {})
    }
    throw error
  } finally {
    await context.close()
  }
  process.stdout.write(`  pages ${viewport} ${locale} passed\n`)
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    for (const viewport of ['desktop', 'phone']) {
      if (runs('pages')) {
        await pagesPass(browser, viewport, 'en-GB', walkAgentPage)
        await pagesPass(browser, viewport, 'en-GB', walkOutbox)
      }
      if (runs('clients')) {
        await clientsPass(browser, viewport, 'en-GB', async (h) => {
          const state = salesState()
          await installSalesRoutes(h, state)
          await walkChannelAgents(h, state)
          await walkConversationRecords(h, state)
          await walkAlerts(h, state)
        })
      }
      if (runs('website')) await clientsPass(browser, viewport, 'en-GB', walkWebsiteChat)
    }
    if (runs('locales')) {
      for (const locale of ['cs', 'de']) {
        await pagesPass(browser, 'desktop', locale, walkAgentPage)
        await clientsPass(browser, 'desktop', locale, async (h) => {
          const state = salesState()
          await installSalesRoutes(h, state)
          await walkChannelAgents(h, state)
          await walkConversationRecords(h, state)
        })
      }
    }
    process.stdout.write(`Sales agent screens passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })

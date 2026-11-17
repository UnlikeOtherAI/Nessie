#!/usr/bin/env node
// Facebook and Instagram in Clients, walked in a real browser against the
// Clients fixture (docs/plans/2026-09-28-comms/meta-channels.md §10,
// meta-channel-agents.md §8): every screen in every state at 1280 and 390 px,
// the Inbox, composer and connect form at 320 px too, and the connect page,
// channel page and composer in German and Czech to catch longer words.
// Screenshots go to COMMS_SHOTS_DIR as <viewport>-<screen>-<state>.png.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { startAdmin } from '../connected-mail/servers.mjs'
import { walkChannelPage, shotChannelPage } from './meta-channel-page.mjs'
import { walkChannels, walkConnectForm } from './meta-channels.mjs'
import { createHarness } from './meta-harness.mjs'
import { walkAgentLine, walkComposer, walkInbox, walkReader } from './meta-inbox.mjs'
import { walkAttachments } from './meta-attachments.mjs'
import { walkReceipts } from './meta-receipts.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'comms-meta', 'screenshots')

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
  phone320: { width: 320, height: 700 },
}

const pass = async (browser, viewport, locale, walk) => {
  const harness = await createHarness(browser, { ...VIEWPORTS[viewport], locale, shots, viewport })
  try {
    await walk(harness)
    await harness.close()
  } catch (error) {
    await harness.page.screenshot({ path: join(shots, `FAILED-${viewport}-${locale}.png`), fullPage: true }).catch(() => {})
    process.stderr.write(`${viewport} ${locale} errors so far:\n${harness.errors.join('\n')}\n`)
    throw error
  }
  process.stdout.write(`  ${viewport} ${locale} passed\n`)
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  try {
    for (const viewport of ['desktop', 'phone']) {
      await pass(browser, viewport, 'en-GB', async (h) => {
        await walkChannels(h)
        await walkChannelPage(h)
        await walkInbox(h)
        await walkReader(h)
        await walkReceipts(h)
        await walkAgentLine(h)
        await walkComposer(h)
        await walkAttachments(h)
      })
    }
    await pass(browser, 'phone320', 'en-GB', async (h) => {
      await walkInbox(h)
      await walkReader(h)
      await walkComposer(h, { refusals: false })
      await walkConnectForm(h)
    })
    for (const locale of ['de', 'cs']) {
      await pass(browser, 'phone', locale, async (h) => {
        await walkConnectForm(h)
        await shotChannelPage(h)
        await walkComposer(h, { refusals: false })
      })
    }
    process.stdout.write(`Facebook & Instagram browser workflow passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })

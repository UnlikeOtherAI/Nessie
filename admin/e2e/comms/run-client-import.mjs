#!/usr/bin/env node
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { walkClientImport, walkClientImportValidation } from './client-import.mjs'
import { walkListRenames } from './client-import-menu.mjs'
import { createCommsPage as createPage } from './page.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-import', 'screenshots')
const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    await warmAdmin(browser, '/comms/customers')
    const journey = process.argv.includes('--lists-only') ? walkListRenames
      : process.argv.includes('--validation-only') ? walkClientImportValidation : walkClientImport
    await journey({ adminUrl, browser, createCommsFixtures, createPage, shots })
    process.stdout.write(`Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}
run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })

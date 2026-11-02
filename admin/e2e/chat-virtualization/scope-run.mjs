import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { runDateScope, runMailScopes, runTopPrepend } from './mail-scope-run.mjs'
import { runAdapters } from './adapters-run.mjs'
import { runThresholds } from './threshold-run.mjs'

// Focused rerun after changes limited to keyed prepend detection/owner scope.
const directory = resolve(REPO_ROOT, 'e2e/screenshots/chat-virtualization')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(directory, { recursive: true })
  if (process.argv.includes('--date-focus')) {
    for (const width of [1280, 390]) {
      await runTopPrepend(browser, width)
      await runTopPrepend(browser, width, true)
      await runTopPrepend(browser, width, true, true)
      await runDateScope(browser, width)
    }
  } else {
    await runThresholds(browser)
    await runMailScopes(browser, directory)
    await runAdapters(browser, directory, ['channel', 'preview'])
  }
  console.log('chat virtualization focused scope: all checks passed')
} finally {
  await browser.close()
  await stopProcess(admin)
}

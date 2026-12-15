import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkComputerCache } from './computer-cache-checks.mjs'

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const output = resolve(REPO_ROOT, 'e2e/screenshots/computer-cache')
  await mkdir(output, { recursive: true })
  await checkComputerCache(browser, output)
  console.log(`Computer cache and status checks passed: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

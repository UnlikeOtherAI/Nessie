import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkBuilds } from './builds.mjs'

const admin = await startAdmin()
try {
  const browser = await launchBrowser()
  try {
    await checkBuilds(browser)
  } finally {
    await browser.close()
  }
} finally {
  await stopProcess(admin)
}

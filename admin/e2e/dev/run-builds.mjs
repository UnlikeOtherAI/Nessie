import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkBuilds } from './builds.mjs'
import { checkBuilderella } from './builderella.mjs'

const admin = await startAdmin({ env: { NESSIE_DEV_E2E_FIXTURE: '1' } })
try {
  const browser = await launchBrowser()
  try {
    // Wait for Vite's cold first-compile of both entry documents before
    // running the suite's 30s page.goto assertions.
    const warm = await browser.newPage()
    try {
      await warm.goto(`${ADMIN_URL}/e2e/dev/index.html?page=machines`, { timeout: 120_000 })
      await warm.goto(`${ADMIN_URL}/builderella.html`, { timeout: 120_000 })
    } finally {
      await warm.close()
    }
    await checkBuilds(browser)
    await checkBuilderella(browser)
  } finally {
    await browser.close()
  }
} finally {
  await stopProcess(admin)
}

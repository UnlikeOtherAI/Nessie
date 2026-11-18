// nessie.works docs, headless: the guide sections written for supervised
// members, a hired agent's access and Your settings exist at their stable
// English ids, in English and in Czech, and the pages fit a phone.
//
//   pnpm --filter @nessie/web test:e2e:docs-sections
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '../..')
const port = Number(process.env.WEB_E2E_PORT ?? 5498)
const origin = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'),
  '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: resolve(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, VITE_NESSIE_API_ORIGIN: 'https://api.example.test', VITE_NESSIE_SITE: 'work' },
})
let log = ''
server.stdout.on('data', (chunk) => { log += chunk })
server.stderr.on('data', (chunk) => { log += chunk })

const pages = [
  {
    ids: ['supervised-members', 'mark-a-member-supervised', 'invite-a-supervised-member', 'read-their-conversations',
      'what-a-supervised-member-cannot-do', 'guidance-hours-and-agents', 'guidance', 'hours', 'agents-they-may-use',
      'alerts-about-a-supervised-member', 'safeguarding'],
    paths: { cs: '/cs/dokumentace/people', en: '/docs/people' },
  },
  {
    ids: ['where-to-find-it', 'how-you-appear', 'your-calendar', 'connect-a-microsoft-calendar', 'what-agents-read',
      'when-an-account-stops-working', 'access-keys', 'show-or-copy-a-key', 'edit-a-key', 'good-to-know'],
    paths: { cs: '/cs/dokumentace/vase-nastaveni', en: '/docs/your-settings' },
  },
  { ids: ['hire', 'hire-access', 'sharing', 'members-may-start-a-chat'],
    paths: { cs: '/cs/dokumentace/agenti', en: '/docs/agents' } },
]

let browser
const errors = []
try {
  let ready = false
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (server.exitCode !== null) throw new Error(log)
    try {
      const response = await fetch(origin)
      ready = response.ok && (await response.text()).includes('/@vite/client')
      if (ready) break
    } catch { /* Wait for this worktree's server. */ }
    await new Promise((done) => setTimeout(done, 250))
  }
  assert.ok(ready, `Vite did not start: ${log}`)
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })

  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    await context.addInitScript(() => localStorage.setItem('nessie-cookie-consent', JSON.stringify({ analytics: false })))
    // The region lookup is another service; it is not run here.
    await context.route('https://api.example.test/**', (route) => route.fulfill({ status: 204, body: '' }))
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const { ids, paths } of pages) {
      for (const [language, path] of Object.entries(paths)) {
        await page.goto(`${origin}${path}`, { waitUntil: 'networkidle' })
        await page.locator(`#${ids[0]}`).waitFor()
        for (const id of ids) {
          assert.equal(await page.locator(`h2#${id}, h3#${id}`).count(), 1, `${path} (${language}) has #${id}`)
        }
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        assert.ok(fits, `${path} does not scroll sideways at ${width}`)
        const evidence = process.env.DOCS_SECTIONS_EVIDENCE_DIR
        if (evidence && ids.includes('members-may-start-a-chat')) {
          await page.locator('#members-may-start-a-chat').scrollIntoViewIfNeeded()
          await page.screenshot({ path: resolve(evidence, `${width}-${language}-members-may-start-a-chat.png`) })
        }
      }
    }
    await context.close()
  }
  assert.deepEqual(errors, [], 'no page errors')
  console.log('docs sections: ok')
} finally {
  await browser?.close()
  server.kill()
}

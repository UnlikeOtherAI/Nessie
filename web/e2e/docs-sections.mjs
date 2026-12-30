// nessie.works docs, headless: the guide sections written for supervised
// members, a hired agent's access and Your settings exist at their stable
// English ids, in English and in Czech, every picture loads, and the pages fit
// a phone. WEB_E2E_EVIDENCE_DIR (outside the checkout) keeps screenshots of the
// Calendar section.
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
  { ids: ['tool-sections'], paths: { cs: '/cs/dokumentace/mcp', en: '/docs/mcp' } },
  { ids: ['manage-connections'], paths: { cs: '/cs/dokumentace/pripojeni', en: '/docs/connect' } },
  {
    ids: ['where-to-find-it', 'what-t3-code-is', 'sessions', 'organize-t3-sessions', 'connect-t3-code'],
    paths: { cs: '/cs/dokumentace/dev', en: '/docs/dev' },
  },
  {
    ids: ['where-you-stay-in-control', 'start'],
    paths: { cs: '/cs/softwarova-dilna', en: '/software-factory' },
  },
  {
    ids: ['plan-your-days', 'plan-shifts', 'team-calendar', 'calendars-kept-in-nessie', 'supervised-members', 'mark-a-member-supervised', 'invite-a-supervised-member', 'read-their-conversations',
      'what-a-supervised-member-cannot-do', 'guidance-hours-and-agents', 'guidance', 'hours', 'agents-they-may-use',
      'alerts-about-a-supervised-member', 'safeguarding'],
    paths: { cs: '/cs/dokumentace/people', en: '/docs/people' },
  },
  {
    ids: ['where-to-find-it', 'how-you-appear', 'your-calendar', 'connect-a-microsoft-calendar', 'what-agents-read',
      'when-an-account-stops-working', 'access-keys', 'show-or-copy-a-key', 'edit-a-key', 'good-to-know'],
    paths: { cs: '/cs/dokumentace/vase-nastaveni', en: '/docs/your-settings' },
  },
  { ids: ['hire', 'hire-access', 'memories'], paths: { cs: '/cs/dokumentace/agenti', en: '/docs/agents' } },
  { ids: ['hire-the-sales-director', 'review'], paths: {
    cs: '/cs/dokumentace/obchodni-agent', en: '/docs/sales-agent',
  } },
  { ids: ['where', 'types', 'manage'], paths: {
    cs: '/cs/dokumentace/spoustece-a-automatizace', en: '/docs/agent-automations',
  } },
  { ids: ['draw-a-workflow', 'export-and-import'], paths: {
    cs: '/cs/dokumentace/pracovni-postupy', en: '/docs/workflows',
  } },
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
        if (ids.includes('where-you-stay-in-control')) {
          await page.getByText(language === 'cs' ? 'Odpovědět v T3 Code' : 'Answer in T3 Code', { exact: true }).first().waitFor()
        }
        if (ids.includes('tool-sections')) {
          for (const name of ['dev-work', 'computers']) {
            const row = page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) })
            assert.match(await row.innerText(), /coding_sessions_read/)
            assert.match(await row.innerText(), /coding_sessions_execute/)
          }
        }
        if (ids.includes('manage-connections')) {
          const text = language === 'cs' ? 'Zeptejte se aplikace, které vývojové tikety'
            : 'Ask the app which Dev tickets'
          await page.getByText(text).waitFor()
          if (process.env.WEB_E2E_EVIDENCE_DIR) {
            await page.locator('#coding-launch').scrollIntoViewIfNeeded()
            const file = resolve(process.env.WEB_E2E_EVIDENCE_DIR, `dev-${language}-${width}.png`)
            await page.screenshot({ path: file })
          }
        }
        if (ids.includes('memories')) {
          await page.getByText(language === 'cs' ? 'Jev před sdílením' : 'Jev checks each version').waitFor()
        }
        if (ids.includes('hire-the-sales-director')) {
          await page.getByText(language === 'cs' ? 'správnému účtu HubSpot' : 'correct HubSpot account').waitFor()
        }
        if (ids.includes('what-t3-code-is')) {
          const session = language === 'cs'
            ? ['Klepněte na počet agentů', 'Oblíbené modely se synchronizují', 'iniciál vedle loga',
              'Připnutý počítač', 'přímo ze záznamu u tiketu']
            : ['Tap the agent count', 'Model favourites sync', 'initials beside the logo',
              'Pin a computer', 'directly from the ticket log']
          for (const text of session) await page.getByText(text).first().waitFor()
          if (process.env.WEB_E2E_EVIDENCE_DIR && language === 'en') {
            await page.locator('#sessions').evaluate(heading => heading.scrollIntoView({ block: 'start' }))
            const file = resolve(process.env.WEB_E2E_EVIDENCE_DIR, `dev-sessions-${width}.png`)
            await page.screenshot({ path: file, animations: 'disabled' })
          }
          await page.getByText(language === 'cs' ? 'zařadit do fronty na další tah' : 'queue a message for the next turn').waitFor()
          const menu = language === 'cs' ? 'Relace' : 'Sessions'
          await page.locator('h2#sessions ~ p').getByText(menu, { exact: true }).first().waitFor()
          await page.getByText(language === 'cs' ? 'šipku dolů' : 'tap the down arrow').first().waitFor()
        }
        if (ids.includes('how-you-appear')) {
          await page.getByText(language === 'cs' ? 'Na iOS a Androidu vyberte tým' : 'On iOS and Android, choose your team').waitFor()
        }
        if (ids.includes('export-and-import')) {
          await page.getByText('.workflow.json', { exact: true }).first().waitFor()
          await page.getByText(language === 'cs' ? 'a vyberte soubor. Přijde jako návrh.' : 'pick the file. It arrives as a draft.').waitFor()
          await page.getByText(language === 'cs' ? 'klepněte na výstup prvního' : 'tap the output of the first').waitFor()
        }
        // A section's picture is there and loads (the Calendar's, in the People guide).
        const broken = await page.evaluate(() => [...document.images].filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.src))
        assert.deepEqual(broken, [], path + ' shows every picture')
        if (process.env.WEB_E2E_EVIDENCE_DIR && ids.includes('team-calendar')) {
          await page.locator('#team-calendar').scrollIntoViewIfNeeded()
          await page.screenshot({ path: resolve(process.env.WEB_E2E_EVIDENCE_DIR, 'people-calendar-' + language + '-' + width + '.png') })
        }
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        assert.ok(fits, `${path} does not scroll sideways at ${width}`)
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

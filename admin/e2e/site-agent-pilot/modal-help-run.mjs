import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin } from '../connected-mail/servers.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { openChatDoorway, settleChatRail } from './header-doorway.mjs'
const output = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
const path = output ? relative(REPO_ROOT, resolve(output)) : ''
if (!output || !isAbsolute(output) || !(path === '..' || path.startsWith('..' + sep) || isAbsolute(path)))
  throw Error('Set an absolute external SITE_AGENT_PILOT_EVIDENCE_DIR')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const evidence = [], failures = []
let admin, browser, completed = false
await mkdir(output, { recursive: true })
const reachable = async locator => assert.ok(await locator.evaluate(element => {
  const b = element.getBoundingClientRect(), hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
  return hit === element || element.contains(hit)
}), 'A visible control must receive the person’s pointer')
try {
  admin = await startAdmin(); browser = await launchBrowser()
  const html = (await (await fetch(ADMIN_URL + '/e2e/site-agent-pilot/global.html')).text())
    .replace('./global-fixture.tsx', '/e2e/site-agent-pilot/global-fixture.tsx')
  assert.ok(html.includes('@vite/client'), 'Use this source fixture through Vite’s actual HTML transform')
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const errors = []
    await context.route(ADMIN_URL + '/admin/site-agents**', route => route.request().resourceType() === 'document'
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.fallback())
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message))
    const take = async name => {
      await settled(page)
      await page.screenshot({ path: resolve(output, width + '-' + name + '.png'), fullPage: true })
      evidence.push({ width, name })
    }
    try {
      await page.goto(ADMIN_URL + '/admin/site-agents')
      await page.getByRole('button', { name: 'Open sample review', exact: true }).waitFor()
      if (width === 1280) await openChatDoorway(page, { hasHelp: true, mode: 'Help' })
      await page.getByRole('button', { name: 'Open sample review', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Sample review', exact: true })
      const close = dialog.getByRole('button', { name: 'Close', exact: true })
      await close.waitFor(); await reachable(close)
      await dialog.getByRole('textbox', { name: 'Review note', exact: true }).fill('Keep the draft')
      await take('dialog-over-background-help')
      const openHelp = async () => {
        const help = dialog.getByRole('button', { name: 'Assistant', exact: true })
        if (!await help.isVisible()) {
          await dialog.getByRole('button', { name: 'More page actions', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Assistant', exact: true }).click()
        } else await help.click()
        await page.getByRole('tab', { name: 'Help', exact: true }).click(); await settleChatRail(page)
      }
      await openHelp()
      const hide = page.getByTestId('help-rail').getByRole('button', { name: 'Hide help', exact: true })
      await reachable(hide); await take('help-opened-from-dialog')
      assert.ok(await page.getByTestId('help-rail').evaluate(element =>
        element.parentElement.contains(document.activeElement)), 'Explicit dialog Help owns keyboard focus')
      await page.keyboard.press('Escape')
      await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
      await dialog.waitFor()
      assert.equal(await dialog.getByRole('textbox', { name: 'Review note', exact: true }).inputValue(), 'Keep the draft')
      await openHelp(); await reachable(hide)
      await take('help-reopened-after-escape')
      if (width === 1280) {
        await dialog.getByRole('button', { name: 'Open nested confirmation', exact: true }).click()
        const nested = page.getByRole('dialog', { name: 'Sample confirmation', exact: true })
        await reachable(nested.getByRole('button', { name: 'Close', exact: true }))
        await take('nested-confirmation-over-help')
        await nested.getByRole('button', { name: 'Return to review', exact: true }).click()
        await nested.waitFor({ state: 'detached' }); await reachable(hide)
      }
      await hide.click(); await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
      await reachable(close)
      assert.equal(await dialog.getByRole('textbox', { name: 'Review note', exact: true }).inputValue(), 'Keep the draft')
      await close.click(); await dialog.waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Open sample review', exact: true }).click()
      await close.waitFor(); await reachable(close); await take('later-dialog-keeps-help-beneath')
      await close.click(); await dialog.waitFor({ state: 'detached' })
      assert.deepEqual(errors, [])
    } catch (error) { await take('failed'); failures.push(String(error)); throw error }
    finally { await context.close() }
  }
  completed = true
} finally {
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ revision, hostname: hostname(),
    completed, evidence, failures }, null, 2) + '\n')
  await browser?.close(); await admin?.stop()
}

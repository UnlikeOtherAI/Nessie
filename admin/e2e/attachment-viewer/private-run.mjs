import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const repo = resolve(import.meta.dirname, '../../..')
const target = process.env.ATTACHMENT_PRIVATE_EVIDENCE_DIR
const delta = target ? relative(repo, resolve(target)) : ''
if (!target || !isAbsolute(target) || !(delta === '..' || delta.startsWith('..' + sep) || isAbsolute(delta)))
  throw Error('Set ATTACHMENT_PRIVATE_EVIDENCE_DIR to an absolute directory outside the checkout')
const directory = resolve(target)
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const evidence = []
let completed = false
await mkdir(directory, { recursive: true })
process.env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const inspect = page => page.evaluate(async sourceUrl => {
  const { createPageTools, siteAgentHostRoots } = await import(sourceUrl)
  const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document),
    epoch: () => location.pathname, showHelp: () => false, back: () => false })
  try { return await tools.execute('page_inspect', {}) } finally { tools.dispose() }
}, '/@fs/' + repo.replaceAll('\\', '/') + '/packages/site-agent-browser/src/index.ts')
try {
  for (const width of [1280, 390]) for (const privateContent of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const errors = []
    try {
      await context.route('**/api/v1/finance/drafts/*/files/*', route => {
        assert.equal(route.request().headers().authorization, 'Bearer attachment-viewer-fixture')
        return route.fulfill({ contentType: 'text/plain', body: 'PRIVATE_FINANCE_BODY_CANARY' })
      })
      const page = await context.newPage()
      page.on('pageerror', error => errors.push(String(error)))
      await page.goto(ADMIN_URL + '/e2e/attachment-viewer/index.html?privacy=1' + (privateContent ? '&private=1' : ''))
      const opener = page.getByRole('button', { name: 'Read evidence', exact: true })
      await opener.waitFor()
      const initial = await inspect(page)
      assert.equal(initial.status, 'observed')
      assert.ok(JSON.stringify(initial).includes('Read evidence'), 'The public control must be observable')
      await opener.click()
      const viewer = page.getByTestId('attachment-viewer')
      await viewer.getByText('PRIVATE_FINANCE_BODY_CANARY', { exact: true }).waitFor()
      assert.equal(await viewer.getAttribute('data-nessie-private') !== null, privateContent)
      const back = await page.getByTestId('attachment-back-label').innerText()
      assert.equal(back.includes('PRIVATE_FINANCE_FILENAME'), !privateContent)
      const observation = await inspect(page)
      assert.equal(observation.status, 'observed')
      const serialized = JSON.stringify(observation)
      assert.equal(serialized.includes('PRIVATE_FINANCE_FILENAME'), !privateContent,
        'The ordinary control is a positive observation control; private filename must be excluded')
      if (privateContent) {
        assert.equal(serialized.includes('PRIVATE_FINANCE_BODY_CANARY'), false)
        await page.screenshot({ path: resolve(directory, width + '-private-attachment.png'), fullPage: true })
      }
      await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
      assert.equal(await opener.evaluate(element => element === document.activeElement), true)
      assert.deepEqual(errors, [])
      evidence.push({ width, privateContent, back, observed: observation.status })
    } finally { await context.close() }
  }
  completed = true
} finally {
  try { await writeFile(resolve(directory, 'evidence.json'), JSON.stringify({ revision,
    host: process.env.COMPUTERNAME, completed, evidence }, null, 2)) }
  finally { await browser.close(); await stopProcess(server) }
}

import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.DOCX_IMPORT_EVIDENCE_DIR || '/tmp/nessie-docx-evidence')
process.env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(evidence, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true })
    const errors = []
    let refuseDownload = false
    await context.route('**/api/**', route => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: [] }),
    }))
    await context.route('**/api/knowledge-base/pages/*/versions/*/download', route => {
      assert.equal(route.request().headers().authorization, 'Bearer attachment-viewer-fixture')
      return route.fulfill(refuseDownload ? { status: 503, body: 'Unavailable' } : {
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        body: 'synthetic immutable Word original',
      })
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?docx=1`, { waitUntil: 'networkidle' })
    await page.getByText('Formatting may differ from the original.', { exact: true }).waitFor()
    const body = page.getByTestId('native-docx-body')
    assert.equal(await body.locator('h1').textContent(), 'Autumn project plan')
    assert.equal(await body.locator('li').count(), 2)
    assert.equal(await body.locator('table').count(), 1)
    assert.equal(await body.locator('img').count(), 1)
    await page.screenshot({ path: resolve(evidence, `native-read-${width}.png`), fullPage: true })
    const downloadEvent = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download original', exact: true }).click()
    const download = await downloadEvent
    assert.equal(download.suggestedFilename(), 'Autumn plan.docx', 'original filename survives the native title')
    assert.equal(await readFile(await download.path(), 'utf8'), 'synthetic immutable Word original')
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const editor = body.getByRole('textbox')
    await editor.locator('p').filter({ hasText: 'A short plan' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Updated by the team.')
    await page.screenshot({ path: resolve(evidence, `native-edit-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    assert.match(await page.getByTestId('native-docx-saved').textContent(), /Updated by the team/)
    assert.equal(await body.locator('li').count(), 2)
    assert.equal(await body.locator('table').count(), 1)
    assert.equal(await body.locator('img').count(), 1, 'image survives a native edit and save')
    refuseDownload = true
    await page.getByRole('button', { name: 'Download original', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Could not download the original' }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`DOCX native editor fixture passed; evidence: ${evidence}`)
} finally {
  await browser.close()
  await stopProcess(server)
}

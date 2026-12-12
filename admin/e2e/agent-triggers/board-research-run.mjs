import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { VIEWPORTS, SHOTS, assertNoSidewaysScroll, openPage, posted, settled } from './helpers.mjs'

assert.ok(process.env.NESSIE_LOG_HISTORY_EVIDENCE_DIR, 'Use an external durable evidence directory.')
const before = process.argv.includes('--before')
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_TRIGGERS_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })
  for (const { name, options } of VIEWPORTS) {
    const scenario = before ? 'agent' : 'research&research-refusal=unavailable'
    const { context, page, errors } = await openPage(browser, options,
      `${scenario}&channel=60000000-0000-4000-8000-000000000002`)
    await page.getByTestId('agent-trigger-create').click()
    const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
    await dialog.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await dialog.getByText('Ticket change', { exact: true }).click()
    await dialog.locator('#ticket-trigger-board option', { hasText: 'Engineering' }).waitFor({ state: 'attached' })
    const toggle = dialog.getByRole('switch', { name: 'Enable sponsored company research' })
    if (before) {
      assert.equal(await toggle.count(), 0)
      await dialog.locator('#ticket-instructions-general').scrollIntoViewIfNeeded()
      await settled(page)
      await page.screenshot({ path: resolve(SHOTS, `rule-default-${options.viewport.width}.png`) })
      await context.close()
      continue
    }
    assert.equal(await toggle.isChecked(), false, `${name}: default off`)
    await toggle.scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: resolve(SHOTS, `rule-default-${options.viewport.width}.png`) })
    await toggle.click()
    await dialog.getByLabel('Trigger name').fill('Research companies serially')
    await dialog.locator('#ticket-instructions-general').fill('Complete one company and save its sourced Checklist, CRM research and dossier before handoff.')
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    const incomplete = dialog.locator('[data-field-error="boardResearch"]')
    await incomplete.waitFor()
    assert.equal((await posted(page)).length, 0, 'incomplete opt-in cannot be saved')
    await incomplete.scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: resolve(SHOTS, `rule-incomplete-${options.viewport.width}.png`) })
    await dialog.getByPlaceholder('Choose the coordinator').fill('Reviewer')
    await page.getByRole('option', { name: /Reviewer/ }).click()
    await dialog.getByLabel('Coordinator’s review rule').selectOption('60000000-0000-4000-8000-000000000020')
    await dialog.getByRole('checkbox', { name: 'Read sourced company research', exact: true }).check()
    const readback = dialog.getByRole('checkbox', { name: 'Read-only action: may check an uncertain result' })
    await readback.check()
    await dialog.getByRole('checkbox', { name: 'Save a sourced company note', exact: true }).check()
    assert.equal(await readback.nth(1).isDisabled(), true, 'provider mutation cannot be selected as readback')
    await dialog.getByLabel('Trigger name').fill('Research companies serially')
    await dialog.locator('#ticket-instructions-general').fill('Complete one company and save its sourced Checklist, CRM research and dossier before handoff.')
    await dialog.getByText('One company at a time', { exact: true }).scrollIntoViewIfNeeded()
    await settled(page)
    await assertNoSidewaysScroll(page, `${name}: opted-in research`)
    await page.screenshot({ path: resolve(SHOTS, `rule-sponsored-${options.viewport.width}.png`) })
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    const held = dialog.getByText('The original sponsor’s authority is unavailable. This company stays held; retry when the authority service is available.', { exact: true })
    await held.waitFor()
    await held.scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: resolve(SHOTS, `rule-authority-held-${options.viewport.width}.png`) })
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const writes = await posted(page)
    assert.equal(writes.length, 2)
    assert.equal(writes[0].body.config.boardResearch.coordinatorAgentId, '60000000-0000-4000-8000-000000000004')
    assert.equal(writes[0].body.config.boardResearch.localOnly, true)
    assert.equal(writes[0].body.config.boardResearch.dossierIndexing, 'none')
    assert.equal(writes[0].body.config.boardResearchAuthorization, undefined)
    const row = page.getByTestId('agent-trigger-row').filter({ hasText: 'Research companies serially' })
    await row.getByRole('button', { name: 'Pause', exact: true }).click()
    await row.getByRole('button', { name: 'Resume', exact: true }).waitFor()
    await row.getByRole('button', { name: 'Resume', exact: true }).click()
    await row.getByRole('button', { name: 'Pause', exact: true }).waitFor()
    assert.deepEqual((await posted(page)).slice(2).map(write => write.path), [
      '/api/v1/workflows/triggers/60000000-0000-4000-8000-000000000003/pause',
      '/api/v1/workflows/triggers/60000000-0000-4000-8000-000000000003/resume',
    ])
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}

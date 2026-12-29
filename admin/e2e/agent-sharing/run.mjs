import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { clickTab } from '../navigation/lib/page.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.NESSIE_AGENT_SHARING_SCREENSHOTS ?? resolve(homedir(), '.nessie', 'testing', 'agent-sharing')
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const url = `${ADMIN_URL}/e2e/agent-sharing/index.html`
    const writes = () => page.evaluate(() => window.__agentSharingTransfers)
    const action = page.getByTestId('agent-ownership-action')
    const dialog = page.getByRole('dialog')
    const photo = name => page.screenshot({ fullPage: true, path: resolve(output, `${name}-${width}.png`) })
    await page.goto(url, { timeout: 180_000 })
    await page.getByText('Owned by you', { exact: true }).waitFor()
    await page.getByText('Shared', { exact: true }).first().waitFor()
    await page.getByText('Visibility is set when an agent is created and cannot be changed.').waitFor()
    await photo('owned-shared')
    await action.click()
    await dialog.getByText('Transfer ownership of Morning Joke to the team?').waitFor()
    await photo('transfer-confirmation')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(await writes(), [])
    for (const [button, result] of [['Transfer ownership to team', 'Team-owned'], ['Take ownership', 'Owned by you']]) {
      await action.click()
      await dialog.getByRole('button', { name: button, exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.getByText(result, { exact: true }).waitFor()
    }
    assert.deepEqual(await writes(), [null, '00000000-0000-4000-8000-000000000105'])

    await page.goto(`${url}?scenario=create`)
    await clickTab(page, 'Agent visibility', 'Private')
    await page.getByText('Private — only you can see and message this agent.', { exact: true }).waitFor()
    await photo('private-draft')
    await clickTab(page, 'Agent visibility', 'Shared')
    await page.getByText('Shared — this agent can work in shared channels.', { exact: false }).waitFor()
    assert.equal(await action.count(), 0)
    assert.deepEqual(await writes(), [])
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Agent sharing visual proof written to ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

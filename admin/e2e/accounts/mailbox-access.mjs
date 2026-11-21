// Exercise the owner's mailbox settings against the API and a disposable local database.
import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedAccounts } from './seed.mjs'

const walkMailboxAccess = async (page, viewport, accounts) => {
  const agentAccess = page.getByRole('switch', { name: `Let ${accounts.agent.name} use this` })
  await agentAccess.waitFor()
  assert.ok(await agentAccess.getAttribute('aria-checked') === 'false', `${viewport}: Gmail agent access starts off`)
  for (const enabled of [true, false]) {
    const saved = page.waitForResponse(response => response.request().method() === 'PUT'
      && response.url().includes(`/agents/${accounts.agent.id}`) && response.ok())
    await agentAccess.click()
    await saved
    await page.waitForFunction(({ label, enabled }) =>
      document.querySelector(`[role="switch"][aria-label="${label}"]`)?.getAttribute('aria-checked') === String(enabled),
    { label: `Let ${accounts.agent.name} use this`, enabled })
  }
  const share = page.getByRole('button', { name: /^Share with / })
  await share.click()
  let dialog = page.getByRole('dialog')
  await dialog.getByText(/existing and future mail and attachments/).waitFor()
  assert.ok(await dialog.getByRole('button', { name: 'Send verification email' }).isDisabled(),
    `${viewport}: sharing requires its own credential`)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Transfer mailbox', exact: true }).click()
  dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Search people').fill(accounts.recipient.displayName)
  await dialog.getByText(accounts.recipient.displayName, { exact: true }).first().click()
  await dialog.getByText(/must sign in to this Gmail address/).waitFor()
  await dialog.getByRole('button', { name: 'Request transfer' }).click()
  await page.getByText(`Waiting for the new owner to sign in to ${accounts.labels.google}.`, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Cancel request' }).click()
  await page.getByRole('button', { name: 'Transfer mailbox', exact: true }).waitFor()
  console.log(`${viewport}: granted and revoked agent access, reviewed team sharing, requested and cancelled handover`)
}

const api = await startApi()
let admin, browser, accounts
try {
  admin = await startAdmin()
  browser = await launchBrowser()
  const seed = await seedTeam(api)
  accounts = await seedAccounts(seed, { includeRecipient: true })
  for (const viewport of ['desktop', 'phone']) {
    const context = await openViewportContext(browser, { name: viewport, token: seed.token })
    try {
      const { page, errors } = await context.newPage()
      await page.goto(`${ADMIN_URL}/settings/accounts/comms:${accounts.ids.google}`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: accounts.labels.google, exact: true, level: 1 }).waitFor({ timeout: 120_000 })
      await walkMailboxAccess(page, viewport, accounts)
      assert.deepEqual(errors, [], `${viewport}: browser errors`)
    } finally {
      await context.close()
    }
  }
} finally {
  try { await accounts?.cleanup() } finally {
    await browser?.close()
    await stopProcess(admin)
    await stopProcess(api)
  }
}

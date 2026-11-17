#!/usr/bin/env node
// Account's existing grant row is the private owner's PA doorway.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { startAdmin } from '../connected-mail/servers.mjs'
import { createHarness, assert } from './meta-harness.mjs'

const mailbox = '12345678-1234-4234-8234-123456789012'
const assistant = '12345678-1234-4234-8234-123456789013'
const accountId = `mailbox:${mailbox}`
const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-email', 'screenshots')
const account = {
  id: accountId, kind: 'mailbox', service: 'imap', serviceName: 'Other email provider',
  purpose: 'mail', label: 'My business mail', detail: 'ondrej@example.test', scope: 'person',
  owner: { kind: 'person', userId: '66666666-6666-4666-8666-666666666666', displayName: null, isViewer: true },
  status: { word: 'connected', sentence: 'Connected.', remedy: 'none' },
  capabilities: ['Read your email', 'Send email as you'], agents: { rule: 'listed', count: 0, canManage: true },
  actions: [], integration: null, connectedAt: '2026-10-12T10:00:00Z', lastActiveAt: null,
}
const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  try {
    for (const [viewport, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
      const h = await createHarness(browser, { viewport, width, height, shots })
      let allowed = false
      const writes = []
      const agent = () => ({ agentId: assistant, name: 'Personal Assistant', role: null,
        visibility: 'private', allowed, tools: 'on' })
      const grants = () => ({ subjectId: accountId, rule: 'listed', canManage: true,
        manageReason: null, toolsLabel: 'Mailbox tools', agents: [agent()] })
      await h.context.route('**/api/**', (route, request) => {
        const path = decodeURIComponent(new URL(request.url()).pathname)
        const json = (data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
        if (path === '/api/comms/providers') return h.fixture.shell.respond(route, request)
        if (path === '/api/accounts') return json({ accounts: [account] })
        if (path === '/api/accounts/access-check-capability') return json({ allowed: false })
        if (path === '/api/mailbox-connections') return json({ connections: [] })
        if (path === `/api/accounts/${accountId}`) return json({ account,
          usedIn: { agents: allowed ? [{ id: assistant, name: 'Personal Assistant', reason: 'may_use' }] : [], automations: [], browsers: [], projects: [], hiddenCount: 0 } })
        if (path === `/api/accounts/${accountId}/agents`) return json(grants())
        if (path === `/api/accounts/${accountId}/agents/${assistant}` && request.method() === 'PUT') {
          allowed = JSON.parse(request.postData()).allowed
          writes.push(allowed)
          return json({ subjectId: accountId, agent: agent() })
        }
        return h.fixture.respond(route, request)
      })
      await h.goto('/settings/accounts')
      await h.page.getByText(account.label, { exact: true }).click()
      await h.page.waitForURL(`**/settings/accounts/*${mailbox}`)
      const toggle = h.page.getByRole('switch', { name: 'Let Personal Assistant use this', exact: true })
      await toggle.waitFor()
      assert(await toggle.getAttribute('aria-checked') === 'false', 'the private PA grant must start explicit')
      await toggle.click()
      await h.page.waitForFunction((state) => document.querySelector(
        '[role="switch"][aria-label="Let Personal Assistant use this"]')?.getAttribute('aria-checked') === state, 'true')
      assert(await toggle.getAttribute('aria-checked') === 'true', 'the saved owner grant must render on')
      await h.shot('private-mailbox', 'assistant-allowed', { scrollTo: toggle })
      await toggle.click()
      await h.page.waitForFunction((state) => document.querySelector(
        '[role="switch"][aria-label="Let Personal Assistant use this"]')?.getAttribute('aria-checked') === state, 'false')
      assert(await toggle.getAttribute('aria-checked') === 'false', 'the revoked owner grant must render off')
      assert(JSON.stringify(writes) === '[true,false]', 'both changes must use the account grant endpoint')
      await h.close()
      process.stdout.write(`${viewport} private-mailbox assistant grant flow passed\n`)
    }
  } finally { await browser.close(); await admin.stop() }
}
run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })

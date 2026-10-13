#!/usr/bin/env node
// Shared email reuses the same Clients channel agent controls, reached from Channels.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { startAdmin } from '../connected-mail/servers.mjs'
import { createHarness, assert } from './meta-harness.mjs'
import { metaIds } from './meta-fixtures.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-email', 'screenshots')
const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    for (const [viewport, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
      const h = await createHarness(browser, { viewport, width, height, shots })
      const { page, fixture } = h
      const email = fixture.ids.endpoint
      let agents = []
      const candidates = [{ agentId: metaIds.juno, name: 'Support', visibility: 'team' }]
      // Same server contract as the enrolled email route; no provider calls.
      await h.context.route(`**/api/comms/endpoints/${email}/**`, (route, request) => {
        const url = new URL(request.url())
        const rest = url.pathname.split(`${email}/`)[1]
        const json = (data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
        if (rest === 'agents') return json({ agents, roomChannelId: null })
        if (rest === 'agent-candidates') return json({ agents: candidates.filter((candidate) =>
          !agents.some((agent) => agent.agentId === candidate.agentId)) })
        if (rest?.startsWith('agents/') && request.method() === 'PUT') {
          const { mode } = JSON.parse(request.postData())
          agents = [{ ...candidates[0], mode, authorized: true }]
          return json({ agentId: metaIds.juno, mode })
        }
        return fixture.respond(route, request)
      })
      fixture.setEmailAgentManagement(true)
      await h.goto('/comms/accounts')
      try { await page.getByText('support@example.com', { exact: true }).click() }
      catch (error) {
        await page.screenshot({ path: join(shots, `${viewport}-failure.png`), fullPage: true })
        throw new Error(`${error.message}\n${(await page.locator('body').innerText()).slice(0, 1600)}\n`
          + JSON.stringify(h.errors))
      }
      await page.waitForURL(`**/comms/accounts/${email}`)
      const section = page.getByRole('region', { name: 'Agents', exact: true })
      await section.getByRole('combobox', { name: 'Choose an agent' }).selectOption(metaIds.juno)
      await section.getByRole('combobox', { name: 'Role for the new agent' }).selectOption('auto')
      await section.getByRole('button', { name: 'Add agent' }).click()
      await section.getByRole('link', { name: 'Support', exact: true }).waitFor()
      assert(await section.getByRole('combobox', { name: 'Role for Support' }).inputValue() === 'auto',
        'the existing email channel section did not save automatic responder mode')
      await h.shot('email-channel', 'automatic-support', { scrollTo: section })
      await section.getByRole('combobox', { name: 'Role for Support' }).selectOption('draft')
      await section.getByText('Drafts a reply to every new message. A person approves each one.').first().waitFor()
      assert(agents[0]?.mode === 'draft', 'email role edit did not use the same endpoint route')
      await h.close()
      process.stdout.write(`${viewport} enrolled-email agent flow passed\n`)
    }
  } finally { await browser.close(); await admin.stop() }
}
run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })

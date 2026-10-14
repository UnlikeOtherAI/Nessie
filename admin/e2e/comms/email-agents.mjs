#!/usr/bin/env node
// Shared email reuses the same Clients channel agent controls, reached from Channels.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { startAdmin, adminUrl } from '../connected-mail/servers.mjs'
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
      const questionChannels = [{ id: metaIds.room, label: 'Book questions', project: 'Book catalogue' }]
      // Same server contract as the enrolled email route; no provider calls.
      await h.context.route(`**/api/comms/endpoints/${email}/**`, (route, request) => {
        const url = new URL(request.url())
        const rest = url.pathname.split(`${email}/`)[1]
        const json = (data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
        if (rest === 'agents') return json({ agents, roomChannelId: null })
        if (rest === 'agent-candidates') return json({ agents: candidates.filter((candidate) =>
          !agents.some((agent) => agent.agentId === candidate.agentId)) })
        if (rest?.startsWith('agents/') && request.method() === 'PUT') {
          const { mode, questionChannelId } = JSON.parse(request.postData())
          agents = [{ ...candidates[0], mode, authorized: true, questionChannels, questionToolPolicy: 'disabled',
            questionChannelId: questionChannelId === undefined
              ? agents[0]?.questionChannelId ?? null : questionChannelId }]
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
      const questionTarget = section.getByRole('combobox', { name: 'Ask colleagues in · Support' })
      assert(await questionTarget.inputValue() === '', 'project questions must be off until explicitly configured')
      const toolsDoorway = section.getByRole('link', { name: 'Agent tools', exact: true })
      assert(await toolsDoorway.getAttribute('href') === `/admin/agents/${metaIds.juno}?tab=access`,
        'an explicit question-tool denial needs its existing Tools doorway')
      await questionTarget.selectOption(metaIds.room)
      await section.getByRole('link', { name: 'Open question channel' }).waitFor()
      assert(agents[0].questionChannelId === metaIds.room, 'target did not use the canonical named-agent role writer')
      assert(await section.getByRole('link', { name: 'Open question channel' }).getAttribute('href') === `/channels/${metaIds.room}`,
        'the target lacks its canonical channel doorway')
      await h.shot('email-channel', 'automatic-support', { scrollTo: section })
      await section.getByRole('combobox', { name: 'Role for Support' }).selectOption('draft')
      await section.getByText('Drafts a reply to every new message. A person approves each one.').first().waitFor()
      assert(agents[0]?.mode === 'draft', 'email role edit did not use the same endpoint route')
      assert(agents[0]?.questionChannelId === metaIds.room, 'changing reply mode must preserve the explicit target')
      await page.goto(`${adminUrl}/e2e/finance-cards/index.html?scenario=clients-question`)
      const card = page.getByTestId('customer-question')
      await card.getByRole('heading', { name: 'Answer for a customer' }).waitFor()
      await card.getByText('book-customer@example.test', { exact: true }).waitFor()
      assert(await card.getByRole('textbox').count() === 1, 'the colleague gets exactly one answer field')
      await card.getByRole('button', { name: 'Share answer', exact: true }).click()
      assert(await page.evaluate(() => window.__financePosts.length) === 0, 'empty answers must not be shared')
      await card.getByLabel('Answer to share with this customer').fill('Jo, jeden podepsaný výtisk máme, np 🙂')
      await h.shot('customer-question', 'ready-to-share', { scrollTo: card })
      await card.getByRole('button', { name: 'Share answer', exact: true }).click()
      await card.getByText('Answer shared; the customer’s agent is resuming.', { exact: true }).waitFor()
      const submitted = await page.evaluate(() => window.__financePosts[0].body)
      assert(submitted.actionKey === 'share_answer' && submitted.values.answer === 'Jo, jeden podepsaný výtisk máme, np 🙂',
        'only the exact intentional answer reaches the card response contract')
      assert(!await card.getByText('Sent to the customer.', { exact: true }).count(), 'sharing cannot claim SMTP delivery')
      await h.shot('customer-question', 'answer-shared', { scrollTo: card })
      await h.close()
      const localized = await createHarness(browser, { viewport, width, height, shots, locale: 'cs' })
      await localized.goto('/e2e/finance-cards/index.html?scenario=clients-question')
      const localizedCard = localized.page.getByTestId('customer-question')
      await localizedCard.getByRole('heading', { name: 'Odpověď pro zákazníka' }).waitFor()
      await localizedCard.getByLabel('Odpověď ke sdílení s tímto zákazníkem').fill('Jo, jeden podepsaný výtisk máme, np 🙂')
      await localized.shot('customer-question', 'ready-to-share', { scrollTo: localizedCard })
      await localizedCard.getByRole('button', { name: 'Sdílet odpověď', exact: true }).click()
      await localizedCard.getByText('Odpověď byla sdílena; zákazníkův agent pokračuje.', { exact: true }).waitFor()
      await localized.shot('customer-question', 'answer-shared', { scrollTo: localizedCard })
      await localized.close()
      process.stdout.write(`${viewport} enrolled-email agent flow passed\n`)
    }
  } finally { await browser.close(); await admin.stop() }
}
run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })

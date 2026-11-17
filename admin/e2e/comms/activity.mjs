// Clients -> agent activity with real API reads and an isolated database.
// The surrounding shell and customer conversation use the existing Clients fixture.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { createClientsActivityFixture } from '../../../api/test/support/clients-activity-fixture.ts'
import { startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createHarness, assert } from './meta-harness.mjs'
import { automationStates, metaIds } from './meta-fixtures.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-activity', 'screenshots')

const run = async () => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must name an isolated, migrated test database')
  await mkdir(shots, { recursive: true })
  const fixture = await createClientsActivityFixture()
  let admin
  let browser
  try {
    const { app, prisma, org, team, room, thread, message } = fixture
    const agent = await prisma.agent.create({ data: {
      organizationId: org.id, teamId: team.id, name: 'Support agent', visibility: 'team',
    } })
    const conversation = await prisma.thread.create({ data: {
      channelId: room.id, agentId: agent.id, title: 'Customer support',
    } })
    await prisma.message.create({ data: {
      threadId: conversation.id, agentId: agent.id, role: 'assistant', content: message.content,
    } })
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    assert((await fetch(`${origin}/health`)).ok, 'activity test API did not start')
    admin = await startAdmin()
    browser = withShellBoot(await chromium.launch(
      { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
    await warmAdmin(browser, `/comms/conversations/${metaIds.dana}`)
    for (const [viewport, size] of Object.entries({
      desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 },
    })) {
      const h = await createHarness(browser, { ...size, shots, viewport })
      h.fixture.meta.setConversation(metaIds.dana, {
        automation: { ...automationStates.on, activity: { channelId: room.id, threadId: conversation.id } },
      })
      // Route the room's contract through Fastify instead of replacing its permission answers.
      await h.context.route('**/api/**', async (route, request) => {
        const url = new URL(request.url())
        const inRoom = url.pathname.startsWith(`/api/channels/${room.id}`)
          || [thread.id, conversation.id].some((id) => url.pathname.startsWith(`/api/threads/${id}/`))
        if (!inRoom) return route.fallback()
        if (url.pathname.endsWith('/call')) return route.fallback()
        if (url.pathname.endsWith('/stream')) return route.fulfill({
          body: ': connected\n\n', contentType: 'text/event-stream',
        })
        // Document streaming is independent of this history-read regression.
        if (url.pathname.endsWith('/document-streams')) return route.fulfill({
          body: JSON.stringify({ data: [] }), contentType: 'application/json',
        })
        const response = await app.inject({
          method: request.method(), url: `${url.pathname}${url.search}`,
          ...(request.postData() ? { payload: request.postData(), headers: { 'content-type': 'application/json' } } : {}),
        })
        await route.fulfill({ status: response.statusCode, body: response.body, contentType: 'application/json' })
      })
      try {
        await h.goto(`/comms/conversations/${metaIds.dana}`)
        await h.page.getByRole('link', { name: 'Agent activity', exact: true }).click()
        await h.page.getByText(message.content, { exact: true }).waitFor()
        assert(h.page.url().includes(`/threads/${conversation.id}`), 'activity did not open its conversation')
        assert(await h.page.getByRole('button', { name: 'Join', exact: true }).count() === 0, 'activity requires Join')
        await h.shot('activity', 'conversation')
        await h.reload()
        await h.page.getByText(message.content, { exact: true }).waitFor()
        await h.goto(`/channels/${room.id}`)
        await h.page.getByText(message.content, { exact: true }).waitFor()
        assert(await h.page.getByText('Could not load messages.', { exact: false }).count() === 0, 'history failed')
        await h.shot('activity', 'room')
        await h.close()
        process.stdout.write(`${viewport}: Clients activity link, reload and room history passed\n`)
      } catch (error) {
        await h.page.screenshot({ path: join(shots, `FAILED-${viewport}.png`), fullPage: true })
        process.stderr.write(`${h.errors.join('\n')}\n`)
        await h.context.close()
        throw error
      }
    }
    process.stdout.write(`Clients activity browser journey passed. Screenshots: ${shots}\n`)
  } finally {
    await browser?.close()
    await admin?.stop()
    await fixture.close()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })

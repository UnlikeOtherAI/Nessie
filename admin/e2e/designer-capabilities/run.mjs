import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedDesignerFixture, waitForRun } from './fixture.mjs'
import { ACCOUNTS_ANSWER, buildDesignerScenarios, EMAIL_ANSWER, GRANTED_ANSWER, REVOKED_ANSWER, SLACK_ANSWER } from './scenarios.mjs'

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/designer-capabilities')

const showReply = async (page, text) => {
  const answer = page.getByText(text, { exact: true })
  const replyLink = page.getByText(/^\d+ repl(?:y|ies)$/)
  await answer.or(replyLink).first().waitFor({ timeout: 30_000 })
  if (!await answer.isVisible()) {
    // Agent conversations retain the root request in the feed; its answer is
    // in the reply drawer, the same surface shown in the reported incident.
    await replyLink.click({ timeout: 30_000 })
  }
  await answer.waitFor({ timeout: 30_000 })
}

const submit = async (page, threadId, text) => {
  const composer = page.locator('form.admin-compose:visible [role="textbox"]').last()
  await composer.waitFor({ timeout: 60_000 })
  const sent = page.waitForResponse((response) =>
    response.request().method() === 'POST'
    && response.url().endsWith(`/api/v1/messaging/threads/${threadId}/messages`),
  )
  await composer.click()
  await composer.pressSequentially(text)
  assert.ok((await composer.innerText()).includes(text), 'the rendered composer accepted the request')
  await composer.press('Enter')
  assert.equal((await sent).status(), 201)
}

const main = async () => {
  assert.ok(process.env.DATABASE_URL, 'Set DATABASE_URL to an isolated migrated test database')
  process.env.NESSIE_DB_URL = process.env.DATABASE_URL
  process.env.NESSIE_AUTH_SECRET = 'designer-capabilities-browser-evaluation'
  process.env.NESSIE_MODEL_PROVIDER = 'openai'
  process.env.NESSIE_MODEL_NAME = 'mock-model'
  process.env.NESSIE_MODEL_API_KEY = 'mock-token'
  process.env.OPENAI_API_KEY = 'mock-token'
  await assertFreshServersAvailable()
  await mkdir(screenshots, { recursive: true })

  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let phase = 'grant'
  let scenarios
  let prematureFinalizations = 0
  const model = await createMockLlmServer({
    scenario: parseScenario({ name: 'designer-bootstrap', turns: [{ text: '{}' }], utility: { text: '{}' } }),
    mainScenarioResolver: () => scenarios?.[phase],
    utilityResponder: (prompt) => {
      // Fixed system protocol, not interpretation of the person's language.
      if (prompt.includes('Your previous response reached the provider output limit.')) {
        prematureFinalizations += 1
        return GRANTED_ANSWER
      }
      return undefined
    },
  })
  process.env.NESSIE_MODEL_BASE_URL = `${model.url}/v1`
  const { startMockPipeline, seedScope, cleanupScope } = await import('../../../worker/test-harness/pipeline.ts')
  const { issueSessionToken } = await import('../../../api/src/auth/session.ts')
  const pipeline = await startMockPipeline({ workers: 0 })
  let fixture
  let apiServer
  let adminServer
  let browser
  const contexts = []
  const runIds = []
  let page
  try {
    fixture = await seedDesignerFixture(pipeline.prisma, seedScope)
    scenarios = buildDesignerScenarios(parseScenario, fixture)
    const token = issueSessionToken({
      org: fixture.scope.organizationId,
      proj: fixture.scope.projectId,
      team: fixture.scope.teamId,
      providerId: 'local',
      providerType: 'local-bootstrap',
      roles: ['owner'],
      sub: fixture.scope.userId,
      tv: 0,
    }, process.env.NESSIE_AUTH_SECRET, 3_600, fixture.sessionId).token
    apiServer = await startApi({ reuseExisting: false })
    adminServer = await startAdmin({ reuseExisting: false })
    browser = await launchBrowser()
    const desktop = await openViewportContext(browser, { name: 'desktop', token })
    contexts.push(desktop)
    page = (await desktop.newPage()).page
    const conversationUrl = (index) =>
      `${ADMIN_URL}/channels/${fixture.designer.channelId}/threads/${fixture.conversations[index].id}`

    await page.goto(conversationUrl(0))
    await submit(page, fixture.conversations[0].id,
      'Dej CTO pristup k prohlizeci a nastav mu hlas Puck, prosim.')
    const grantRun = await waitForRun(pipeline.prisma, fixture.designer.agentId, fixture.conversations[0].id)
    runIds.push(grantRun.id)
    assert.equal(grantRun.status, 'completed')
    const calls = await pipeline.prisma.toolCall.findMany({
      where: { runId: grantRun.id }, orderBy: { startedAt: 'asc' },
    })
    for (const name of ['tool_catalog', 'account_connections_list', 'agent_tool_catalog', 'agent_tool_access_inspect', 'agent_tool_access_set', 'agent_update']) {
      const matches = calls.filter((call) => call.toolName === name)
      assert.equal(matches.length, 1, `${name} ran once without replay`)
      assert.equal(matches[0].success, true, `${name}: ${matches[0].outputPreview}`)
    }
    const accounts = calls.find((call) => call.toolName === 'account_connections_list')
    assert.match(accounts.outputPreview, /Browserbase: scope=team; status=active/)
    assert.match(accounts.outputPreview, /Kimi for Coding: status=active/)
    assert.doesNotMatch(accounts.outputPreview, /health=unknown|Browserbase setup or repair/)
    const catalogue = calls.find((call) => call.toolName === 'agent_tool_catalog')
    assert.match(catalogue.outputPreview, /you can call this operation here/)
    assert.doesNotMatch(catalogue.outputPreview, /Personal Assistant only|nobody can grant from a conversation/)
    const target = await pipeline.prisma.agent.findUniqueOrThrow({ where: { id: fixture.scope.agentId } })
    assert.equal(target.toolPolicy?.browser_open, true)
    assert.equal(target.voiceName, 'Puck')
    const budgetStops = await pipeline.prisma.taskEvent.count({
      where: { eventType: 'run.budget_exhausted', task: { runId: grantRun.id } },
    })
    assert.equal(budgetStops, 0, 'provider truncation is not run-budget exhaustion')
    const truncatedInvocations = await pipeline.prisma.tokenLedgerEvent.count({
      where: { runId: grantRun.id, operationType: 'chat', outputTokens: 2_048 },
    })
    assert.equal(truncatedInvocations, 1, 'the scripted truncated response was actually consumed')
    assert.equal(prematureFinalizations, 0, 'reasoning-only truncation must retain tools to finish the work')
    await showReply(page, GRANTED_ANSWER)
    assert.doesNotMatch(await page.locator('body').innerText(), /reached its token limit|Continue this run to finish/)
    await page.screenshot({ path: resolve(screenshots, 'desktop-granted.png'), fullPage: true })

    const phone = await openViewportContext(browser, { name: 'phone', token })
    contexts.push(phone)
    const phonePage = (await phone.newPage()).page
    await phonePage.goto(conversationUrl(0))
    await showReply(phonePage, GRANTED_ANSWER)
    await phonePage.screenshot({ path: resolve(screenshots, 'phone-recovered.png'), fullPage: true })

    phase = 'revoke'
    await page.goto(conversationUrl(1))
    await submit(page, fixture.conversations[1].id, 'Remove CTO browser access; keep its voice.')
    const revokeRun = await waitForRun(pipeline.prisma, fixture.designer.agentId, fixture.conversations[1].id)
    runIds.push(revokeRun.id)
    assert.equal(revokeRun.status, 'completed')
    const updated = await pipeline.prisma.agent.findUniqueOrThrow({ where: { id: fixture.scope.agentId } })
    assert.equal(updated.toolPolicy?.browser_open, undefined, 'revocation removes the explicit grant')
    assert.equal(updated.voiceName, 'Puck')
    await showReply(page, REVOKED_ANSWER)
    await page.reload()
    await showReply(page, REVOKED_ANSWER)
    await page.screenshot({ path: resolve(screenshots, 'desktop-revoked.png'), fullPage: true })
    phase = 'accounts'
    await page.goto(`${ADMIN_URL}/channels/${fixture.assistant.channelId}/threads/${fixture.assistant.threadId}`)
    await submit(page, fixture.assistant.threadId, 'hey, got my brwser key n kimi plan already?')
    const assistantRun = await waitForRun(pipeline.prisma, fixture.assistant.agentId, fixture.assistant.threadId)
    runIds.push(assistantRun.id)
    assert.equal(assistantRun.status, 'completed')
    const assistantLookup = await pipeline.prisma.toolCall.findFirstOrThrow({
      where: { runId: assistantRun.id, toolName: 'account_connections_list' },
    })
    assert.equal(assistantLookup.success, true)
    assert.match(assistantLookup.outputPreview, /Browserbase: scope=team; status=active/)
    assert.match(assistantLookup.outputPreview, /Kimi for Coding: status=active/)
    await showReply(page, ACCOUNTS_ANSWER)
    await page.screenshot({ path: resolve(screenshots, 'assistant-accounts.png'), fullPage: true })

    for (const [index, area, request, answer, expectedTools] of [
      [0, 'email', 'ahoj, pripoj mi email prosim', EMAIL_ANSWER,
        ['tool_catalog', 'tool_catalog', 'email_account_list', 'email_account_connect']],
      [1, 'communications', 'help me hook up slack pls', SLACK_ANSWER,
        ['tool_catalog', 'tool_catalog', 'comms_connect_card']],
    ]) {
      phase = area
      const thread = fixture.assistantConversations[index]
      await page.goto(`${ADMIN_URL}/channels/${fixture.assistant.channelId}/threads/${thread.id}`)
      await submit(page, thread.id, request)
      const run = await waitForRun(pipeline.prisma, fixture.assistant.agentId, thread.id)
      runIds.push(run.id)
      assert.equal(run.status, 'completed')
      const setupCalls = await pipeline.prisma.toolCall.findMany({
        where: { runId: run.id }, orderBy: { startedAt: 'asc' },
      })
      assert.deepEqual(setupCalls.map((call) => call.toolName), expectedTools)
      for (const call of setupCalls) assert.equal(call.success, true, call.outputPreview)
      // Audit previews cap at 1,200 characters; the full guide is tested by the unit suite.
      assert.ok(setupCalls[0].outputPreview.includes('"capabilityId":"email-calendar"'))
      assert.doesNotMatch(setupCalls[0].outputPreview, /inputSchema|model_plans/)
      await showReply(page, answer)
      if (area === 'email') {
        await page.getByRole('button', { name: 'Connect email', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByPlaceholder('name@company.com').waitFor()
        assert.equal(await dialog.locator('input[type="password"]').count(), 0,
          'email starts with the address; credentials never enter the conversation')
        await page.screenshot({ path: resolve(screenshots, 'assistant-email-setup.png'), fullPage: true })
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
        await phonePage.goto(`${ADMIN_URL}/channels/${fixture.assistant.channelId}/threads/${thread.id}`)
        await showReply(phonePage, answer)
        await phonePage.getByRole('button', { name: 'Connect email', exact: true }).click()
        await phonePage.getByRole('dialog').getByPlaceholder('name@company.com').waitFor()
        await phonePage.screenshot({ path: resolve(screenshots, 'phone-email-setup.png'), fullPage: true })
      } else {
        const conversation = page.getByTestId('channel-content-scroll')
        await conversation.getByRole('button', { name: 'Connect Slack', exact: true }).waitFor()
        assert.equal(await conversation.getByRole('button', { name: 'Connect Gmail', exact: true }).count(), 0)
        assert.equal(await conversation.getByRole('button', { name: 'Connect Microsoft', exact: true }).count(), 0)
        await page.screenshot({ path: resolve(screenshots, 'assistant-slack-setup.png'), fullPage: true })
      }
    }

    await page.goto(`${ADMIN_URL}/admin/connections?scope=team:${fixture.scope.teamId}`)
    const browserRow = page.getByRole('row').filter({ hasText: 'cloud browser account' })
    const browserStatus = browserRow.locator('td').nth(1)
    await browserStatus.getByText('Connected', { exact: true }).waitFor()
    assert.equal(await browserStatus.getByText('Turned off', { exact: true }).count(), 0)
    await page.screenshot({ path: resolve(screenshots, 'team-browser-connected.png'), fullPage: true })
    await page.getByRole('radio', { name: 'Other browser team', exact: true }).click()
    await browserStatus.getByText('Turned off', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(screenshots, 'other-team-browser-turned-off.png'), fullPage: true })
    await writeFile(resolve(screenshots, 'verification.json'), JSON.stringify({
      runIds, recoveries: truncatedInvocations, prematureFinalizations, result: 'passed', scriptedInference: true,
    }, null, 2))
    console.log('Designer browser evaluation passed: account discovery, email/Slack setup, team settings, grants, voice, recovery and revoke.')
  } catch (error) {
    if (page) {
      await page.screenshot({ path: resolve(screenshots, 'failure.png'), fullPage: true }).catch(() => {})
      await writeFile(resolve(screenshots, 'failure.txt'), await page.locator('body').innerText()).catch(() => {})
    }
    await writeFile(resolve(screenshots, 'servers.log'),
      `${apiServer?.output() ?? ''}\n${adminServer?.output() ?? ''}`)
    throw error
  } finally {
    for (const context of contexts) await context.close()
    await browser?.close()
    await stopProcess(adminServer)
    await stopProcess(apiServer)
    if (fixture) {
      await cleanupScope(pipeline.prisma, pipeline.pool, fixture.scope, runIds)
      await pipeline.prisma.mcpOAuthSecret.deleteMany({ where: { ref: { in: fixture.secretRefs } } })
    }
    await pipeline.stop()
    await model.close()
  }
}

await main()

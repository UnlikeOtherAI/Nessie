import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

const THREAD = '50000000-0000-4000-8000-000000000001'
const ROOT = '50000000-0000-4000-8000-000000000002'
const AGENT = '50000000-0000-4000-8000-000000000003'
const REPLY = '50000000-0000-4000-8000-000000000004'
const RUN = '50000000-0000-4000-8000-000000000005'
const NEW = '50000000-0000-4000-8000-000000000006'
const T0 = '2026-09-27T11:55:29.463Z'
const root = { id: ROOT, threadId: THREAD, content: 'try again', role: 'user', createdAt: T0, reactions: [] }
const reply = { ...root, id: REPLY, rootMessageId: ROOT, content: 'a také tady' }
const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, channelId: null, organizationId: AGENT,
    projectId: '50000000-0000-4000-8000-0000000000a1', teamId: '50000000-0000-4000-8000-0000000000a2' },
  session: { issuedAt: T0, sessionId: THREAD },
  user: { id: ROOT, displayName: 'Viewer', email: 'viewer@example.test', roleIds: ['member'] },
}

// The real hook consumes real SSE frames. Only transport is controlled; no
// fixture calls a reaction reducer or supplies reactions to the component.
export const verifyReactionFeedback = async (browser) => {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } })
  const held = []
  const errors = []
  const records = new Map([[ROOT, structuredClone(root)], [REPLY, structuredClone(reply)]])
  let holdNextReads = false
  let liveRun = false
  const thinking = []
  try {
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'reaction-fixture')
      if (!localStorage.getItem('nessie.language')) localStorage.setItem('nessie.language', 'en-GB')
      const originalFetch = window.fetch.bind(window)
      window.fetch = (input, init) => {
        const url = String(input)
        if (!url.endsWith('/stream')) return originalFetch(input, init)
        const stream = new ReadableStream({ start(controller) {
          window.__reactionStream = (frame) => controller.enqueue(new TextEncoder().encode(frame))
          init?.signal?.addEventListener('abort', () => controller.close(), { once: true })
        } })
        return Promise.resolve(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
      }
    })
    await context.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/auth/me') return route.fulfill({ json: { data: me } })
      if (url.pathname === '/api/shell/boot') return route.fulfill({ json: { data: shellBootFixture(me) } })
      if (url.pathname === '/api/projects') return route.fulfill({ json: { data: [] } })
      if (url.pathname.endsWith('/thinking')) {
        const data = url.pathname.includes('/runs/')
          ? { entries: thinking, run: { id: RUN, agentId: AGENT, rootMessageId: ROOT, status: 'running' }, truncated: false }
          : { runs: liveRun ? [{ runId: RUN, agentId: AGENT, rootMessageId: ROOT, startedAt: T0,
            lastChunkId: thinking.at(-1)?.id ?? null, entries: thinking }] : [] }
        return route.fulfill({ json: { data } })
      }
      if (url.pathname.endsWith('/document-streams')) return route.fulfill({ json: { data: [] } })
      if (url.pathname.includes('/messages')) {
        const data = structuredClone(url.pathname.endsWith(`/${ROOT}`) ? { data: { message: records.get(ROOT) } }
          : { data: url.searchParams.has('rootMessageId') ? [records.get(REPLY)]
            : [...records.values()].filter((record) => !record.rootMessageId),
          meta: { hasMore: false, nextCursor: null, prevCursor: null } })
        if (holdNextReads) await new Promise((resolve) => held.push(resolve))
        return route.fulfill({ json: data }).catch(() => undefined)
      }
      errors.push(`Unexpected request ${url.pathname}`)
      return route.fulfill({ status: 404, json: {} })
    })
    const page = await context.newPage()
    // The source server compiles a cold route before the page loads; on a busy
    // machine that outlasts Playwright's 30 s default.
    page.setDefaultNavigationTimeout(180_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/run-stop/reactions.html`)
    const channel = page.getByRole('region', { name: 'Channel', exact: true })
    const panel = page.getByRole('region', { name: 'Reply panel', exact: true })
    await channel.getByText('try again', { exact: true }).waitFor()
    await panel.getByText('a také tady', { exact: true }).waitFor()
    await page.waitForFunction(() => typeof window.__reactionStream === 'function')
    holdNextReads = true
    await page.getByRole('button', { name: 'Refresh messages', exact: true }).click()
    await page.waitForTimeout(50)
    assert.equal(held.length, 3, 'all three stale reads are held in flight')
    holdNextReads = false
    const emit = (event, data) => {
      if (event === 'stream.start') liveRun = true
      if (event === 'stream.done') liveRun = false
      const kind = { 'stream.reasoning': 'reasoning', 'stream.thinking.status': 'status' }[event]
      if (kind) thinking.push({ id: data.chunkId, kind, content: data.content, createdAt: T0 })
      if (event === 'message.reaction') {
        const { operation, reaction } = data.mutation
        const record = records.get(reaction.messageId)
        record.reactions = operation === 'remove' ? [] : [reaction]
      }
      return page.evaluate(({ event, data }) => {
        window.__reactionStream(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      }, { event, data })
    }
    const reaction = (messageId, suffix) => ({
      id: `60000000-0000-4000-8000-00000000000${suffix}`, messageId, agentId: AGENT,
      emoji: '👀', createdAt: T0, onBehalfOfUserId: null, userId: null,
    })
    const change = (record, operation) => ({
      messageId: record.messageId, agentId: AGENT, emoji: '👀',
      mutation: { operation, reaction: record },
    })
    const rootReaction = reaction(ROOT, '1')
    const replyReaction = reaction(REPLY, '2')
    await emit('message.reaction', change(rootReaction, 'upsert'))
    await emit('stream.start', { runId: RUN, threadId: THREAD, agentId: AGENT, rootMessageId: ROOT })
    await panel.getByTestId('thinking-bubble').waitFor({ timeout: 1000 })
    for (const surface of [channel, panel.getByTestId('root')]) {
      await surface.getByRole('button', { name: /👀/ }).waitFor({ timeout: 500 })
    }
    await emit('message.reaction', change(replyReaction, 'upsert'))
    await panel.getByTestId('replies').getByRole('button', { name: /👀/ }).waitFor({ timeout: 500 })
    await emit('message.reaction', change(rootReaction, 'upsert'))
    assert.equal((await channel.getByRole('button', { name: /👀/ }).innerText()).trim(), '👀')
    held.splice(0).forEach((release) => release())
    await page.waitForTimeout(500)
    assert.equal(await channel.getByRole('button', { name: /👀/ }).count(), 1, 'stale reads cannot erase eyes')
    const screenshotDir = resolve(REPO_ROOT, 'e2e/screenshots/run-stop')
    await mkdir(screenshotDir, { recursive: true })
    await page.screenshot({ fullPage: true, path: resolve(screenshotDir, 'reaction-before-refetch.png') })
    await emit('stream.reasoning', { runId: RUN, chunkId: '1', content: 'I will choose a joke.' })
    await emit('stream.delta', { runId: RUN, content: 'The completed joke.' })
    await emit('stream.thinking.status', { runId: RUN, chunkId: '2', content: 'checking_completion' })
    const bubble = panel.getByTestId('thinking-bubble')
    await bubble.getByText('Checking the answer is complete…', { exact: true }).waitFor({ timeout: 500 })
    assert.equal(await bubble.getByText('I will choose a joke.', { exact: true }).count(), 0)
    const answerBox = await panel.getByText('The completed joke.', { exact: true }).boundingBox()
    const bubbleBox = await bubble.boundingBox()
    assert.ok(answerBox && bubbleBox && bubbleBox.y >= answerBox.y + answerBox.height,
      'completion status remains below the visible answer')
    await page.screenshot({ fullPage: true, path: resolve(screenshotDir, 'completion-status.png') })
    await bubble.getByRole('button', { name: /View Morning Joke/ }).click()
    const log = page.getByTestId('thought-process-log')
    await log.getByText('Checking the answer is complete…', { exact: true }).waitFor()
    await log.getByText('I will choose a joke.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Close thought process', exact: true }).click()
    await emit('stream.reasoning', { runId: RUN, chunkId: '3', content: 'Now saving the requested record.' })
    await bubble.getByText('Now saving the requested record.', { exact: true }).waitFor({ timeout: 500 })
    assert.equal(await bubble.getByText('Checking the answer is complete…', { exact: true }).count(), 0)
    await emit('stream.done', { runId: RUN })
    await bubble.waitFor({ state: 'detached', timeout: 500 })
    await emit('message.reaction', change(rootReaction, 'remove'))
    await channel.getByRole('button', { name: /👀/ }).waitFor({ state: 'detached', timeout: 500 })
    assert.equal(await panel.getByTestId('root').getByRole('button', { name: /👀/ }).count(), 0)
    assert.equal(await panel.getByTestId('replies').getByRole('button', { name: /👀/ }).count(), 1)
    // Reproduce a post-send refresh that has not yet delivered the new row.
    holdNextReads = true
    await page.getByRole('button', { name: 'Refresh messages', exact: true }).click()
    await page.waitForTimeout(50)
    assert.equal(held.length, 3)
    holdNextReads = false
    records.set(NEW, { ...root, id: NEW, content: 'a fresh request', reactions: [] })
    await emit('message.reaction', change(reaction(NEW, '3'), 'upsert'))
    const newRow = channel.getByRole('article').filter({ hasText: 'a fresh request' })
    await newRow.getByRole('button', { name: /👀/ }).waitFor({ timeout: 1000 })
    held.splice(0).forEach((release) => release())
    await page.waitForTimeout(100)
    assert.equal(await newRow.count(), 1, 'cancelled refresh restarts and reconciles the new message')
    await page.screenshot({ fullPage: true, path: resolve(screenshotDir, 'reaction-new-message.png') })
    await emit('stream.start', { runId: RUN, threadId: THREAD, agentId: AGENT, rootMessageId: ROOT })
    await emit('stream.thinking.status', { runId: RUN, chunkId: '4', content: 'checking_completion' })
    await page.evaluate(() => localStorage.setItem('nessie.language', 'cs'))
    await page.reload()
    await page.getByTestId('thinking-bubble').getByText('Kontroluji, zda je odpověď úplná…', { exact: true }).waitFor()
    assert.equal(await page.getByText('checking_completion', { exact: true }).count(), 0, 'status codes never appear as prose')
    await page.screenshot({ fullPage: true, path: resolve(screenshotDir, 'completion-status-czech-reconnect.png') })
    assert.deepEqual(errors, [])
  } finally {
    held.splice(0).forEach((release) => release())
    await context.close()
  }
}

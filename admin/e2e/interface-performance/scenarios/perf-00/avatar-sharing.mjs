import assert from 'node:assert/strict'
import { channels, ids, installBaselineFixture, uid } from './baseline-fixture.mjs'
import { waitForStackSettled } from '../../../navigation/lib/freeze.mjs'
import { revealHistoryEdge, scrollTranscriptEdge, settleTranscript, transcriptSnapshot,
  verifyHistoryTraversal } from '../perf-01/transcript-probe.js'

const rows = 50
const avatarPath = `/api/users/${ids.user}/avatar`
const avatar = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">'
  + '<rect width="64" height="64" rx="14" fill="#2563eb"/>'
  + '<text x="32" y="42" text-anchor="middle" fill="white" font-size="28" font-family="sans-serif">PR</text></svg>'

/** The real channel and UserAvatar mounts; no production hook/cache seam is replaced. */
export const scenarios = [{ id: 'perf-00-avatar-pending-sharing', ticket: 'PERF-00', fixtureMode: 'mock-http',
  description: 'Fifty actual message avatars share a held authenticated image, then survive composer input',
  samples: 1, warmups: 0,
  prepare: async ({ context, baseURL }) => {
    const fixture = await installBaselineFixture(context)
    const assertionUrl = process.env.PERF41_ASSERT_CANDIDATE_URL
    fixture.assertSingleRead = Boolean(assertionUrl && new URL(baseURL).href === new URL(assertionUrl).href)
    fixture.avatarReads = []
    fixture.historyReads = 0
    fixture.rows = new Map(Array.from({ length: rows }, (_, index) => {
      const row = { id: uid(60_000 + index), threadId: channels[0].defaultThreadId, userId: ids.user,
        author: { id: ids.user, displayName: 'Performance reader', avatarUrl: null, avatarAttachmentId: null },
        role: 'user', agentId: null, rootMessageId: null, reactions: [], attachmentCount: 0,
        content: `Avatar sharing message ${index + 1}`,
        createdAt: new Date(Date.UTC(2026, 0, 4, 0, index)).toISOString() }
      return [row.id, row]
    }))
    let release
    const held = new Promise((resolve) => { release = resolve })
    fixture.releaseAvatar = release
    await context.route(`**${avatarPath}`, async (route) => {
      fixture.avatarReads.push({ method: route.request().method(), path: avatarPath })
      await held
      await route.fulfill({ contentType: 'image/svg+xml', body: avatar })
    })
    await context.route(`**/api/threads/${channels[0].defaultThreadId}/messages`, (route) => {
      fixture.historyReads += 1
      return route.fulfill({ json: { data: [...fixture.rows.values()],
        meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    })
    return fixture
  },
  run: async ({ page, fixture, baseURL }) => {
    try {
      await page.goto(`${baseURL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
      await page.getByText(`Avatar sharing message ${rows}`, { exact: true }).waitFor()
      await settleTranscript(page)
      fixture.initialTranscript = await transcriptSnapshot(page)
      assert.ok(fixture.initialTranscript.mountedIds.length > 0)
      assert.ok(fixture.initialTranscript.mountedIds.length <= rows)
      fixture.heldReads = fixture.avatarReads.length
      assert.ok(fixture.heldReads >= 1, 'the real authenticated image path is exercised')
      fixture.releaseAvatar()
      const historyReads = fixture.historyReads
      fixture.historyCoverage = await verifyHistoryTraversal(page, fixture)
      const decoded = new Set()
      let state = await scrollTranscriptEdge(page, 'start')
      for (let step = 0; step <= rows; step++) {
        await page.waitForFunction(() => {
          const messages = [...document.querySelectorAll('[data-testid="channel-content-scroll"] [data-message-id]')]
          return messages.length > 0 && messages.every(row => {
            const image = row.querySelector('img[src^="blob:"]')
            return image?.complete && image.naturalWidth === 64
          })
        })
        const visible = await page.getByTestId('channel-content-scroll').evaluate(owner => {
          const viewport = owner.getBoundingClientRect()
          return [...owner.querySelectorAll('[data-message-id]')].filter(row => {
            const bounds = row.getBoundingClientRect()
            return bounds.bottom > viewport.top && bounds.top < viewport.bottom
          }).map(row => row.dataset.messageId)
        })
        for (const id of visible) {
          assert.ok(fixture.rows.has(id), 'Only expected message avatars are counted')
          decoded.add(id)
        }
        if (decoded.size === rows) break
        assert.ok(state.height - state.top - state.viewportHeight > 2,
          'Every logical message avatar must decode in the physical viewport before the end')
        await page.getByTestId('channel-content-scroll').evaluate(owner => { owner.scrollTop += owner.clientHeight * 0.75 })
        await settleTranscript(page)
        state = await transcriptSnapshot(page)
      }
      assert.deepEqual([...decoded].sort(), [...fixture.rows.keys()].sort())
      assert.equal(fixture.historyReads, historyReads, 'Avatar traversal reuses loaded message history')
      fixture.decodedAvatars = decoded.size
      await revealHistoryEdge(page, uid(60_000 + rows - 1), 'end')
      fixture.readsAfterTraversal = fixture.avatarReads.length
      if (fixture.assertSingleRead) assert.equal(fixture.readsAfterTraversal, 1,
        'Candidate pending and completed avatar reads share the existing image cache')
      const composer = page.locator('[contenteditable="true"]').filter({ visible: true }).first()
      await composer.fill('Avatar sharing draft')
      assert.equal(await composer.innerText(), 'Avatar sharing draft')
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)))
      assert.equal(fixture.avatarReads.length, fixture.readsAfterTraversal,
        'composer input does not fetch completed avatars again')
      await waitForStackSettled(page)
      const dimensions = await page.evaluate(() => ({
        document: document.documentElement.scrollWidth, viewport: innerWidth,
      }))
      assert.ok(dimensions.document <= dimensions.viewport + 1, 'no document overflow')
      fixture.avatarDimensions = dimensions
    } finally { fixture.releaseAvatar() }
  },
  finalize: async ({ fixture, result }) => {
    result.avatarSharing = { logicalMessages: rows, physicallyDecodedMessageAvatars: fixture.decodedAvatars,
      initialTranscript: fixture.initialTranscript, historyCoverage: fixture.historyCoverage,
      budgetMode: fixture.assertSingleRead ? 'candidate-one-authenticated-read' : 'record-baseline-or-calibration',
      heldAuthenticatedReads: fixture.heldReads, readsAfterTraversal: fixture.readsAfterTraversal,
      completedReads: fixture.avatarReads.length, svgBytesPerResponse: Buffer.byteLength(avatar),
      dimensions: fixture.avatarDimensions,
      method: 'Same real channel/UserAvatar mounts; only the synthetic HTTP bytes are held. No cache or hook mocking.',
      limitations: 'Controlled request-count/rendering evidence; no latency or real UOA provider throughput claim.' }
  },
}]

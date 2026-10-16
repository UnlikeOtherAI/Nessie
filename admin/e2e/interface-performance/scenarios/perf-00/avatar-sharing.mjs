import assert from 'node:assert/strict'
import { channels, ids, installBaselineFixture, uid } from './baseline-fixture.mjs'
import { waitForStackSettled } from '../../../navigation/lib/freeze.mjs'

const rows = 50
const avatarPath = `/api/users/${ids.user}/avatar`
const avatar = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">'
  + '<rect width="64" height="64" rx="14" fill="#2563eb"/>'
  + '<text x="32" y="42" text-anchor="middle" fill="white" font-size="28" font-family="sans-serif">PR</text></svg>'

/** The real channel and UserAvatar mounts; no production hook/cache seam is replaced. */
export const scenarios = [{ id: 'perf-00-avatar-pending-sharing', ticket: 'PERF-00', fixtureMode: 'mock-http',
  description: 'Fifty actual message avatars share a held authenticated image, then survive composer input',
  samples: 1, warmups: 0,
  prepare: async ({ context }) => {
    const fixture = await installBaselineFixture(context)
    fixture.avatarReads = []
    let release
    const held = new Promise((resolve) => { release = resolve })
    fixture.releaseAvatar = release
    await context.route(`**${avatarPath}`, async (route) => {
      fixture.avatarReads.push({ method: route.request().method(), path: avatarPath })
      await held
      await route.fulfill({ contentType: 'image/svg+xml', body: avatar })
    })
    await context.route(`**/api/threads/${channels[0].defaultThreadId}/messages`, (route) => route.fulfill({ json: {
      data: Array.from({ length: rows }, (_, index) => ({
        id: uid(60_000 + index), threadId: channels[0].defaultThreadId, userId: ids.user,
        author: { id: ids.user, displayName: 'Performance reader', avatarUrl: null, avatarAttachmentId: null },
        role: 'user', agentId: null, rootMessageId: null, reactions: [], attachmentCount: 0,
        content: `Avatar sharing message ${index + 1}`,
        createdAt: new Date(Date.UTC(2026, 0, 4, 0, index)).toISOString(),
      })), meta: { hasMore: false, nextCursor: null, prevCursor: null },
    } }))
    return fixture
  },
  run: async ({ page, fixture, baseURL }) => {
    try {
      await page.goto(`${baseURL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
      await page.getByText(`Avatar sharing message ${rows}`, { exact: true }).waitFor()
      assert.equal(await page.locator('[data-message-id]').count(), rows)
      // Real effects have committed all message mounts while the image is held.
      // Frames settle the browser; elapsed time is not an acceptance criterion.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      fixture.heldReads = fixture.avatarReads.length
      assert.ok(fixture.heldReads >= 1, 'the real authenticated image path is exercised')
      fixture.releaseAvatar()
      await page.waitForFunction((expected) => {
        const images = [...document.querySelectorAll('[data-message-id] img[src^="blob:"]')]
        return images.length === expected && images.every((image) => image.complete && image.naturalWidth === 64)
      }, rows)
      const composer = page.locator('[contenteditable="true"]').filter({ visible: true }).first()
      await composer.fill('Avatar sharing draft')
      assert.equal(await composer.innerText(), 'Avatar sharing draft')
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)))
      assert.equal(fixture.avatarReads.length, fixture.heldReads, 'composer input does not fetch completed avatars again')
      await waitForStackSettled(page)
      const dimensions = await page.evaluate(() => ({
        document: document.documentElement.scrollWidth, viewport: innerWidth,
      }))
      assert.ok(dimensions.document <= dimensions.viewport + 1, 'no document overflow')
      fixture.avatarDimensions = dimensions
    } finally { fixture.releaseAvatar() }
  },
  finalize: async ({ fixture, result }) => {
    result.avatarSharing = { renderedMessages: rows, heldAuthenticatedReads: fixture.heldReads,
      completedReads: fixture.avatarReads.length, svgBytesPerResponse: Buffer.byteLength(avatar),
      dimensions: fixture.avatarDimensions,
      method: 'Same real channel/UserAvatar mounts; only the synthetic HTTP bytes are held. No cache or hook mocking.',
      limitations: 'Controlled request-count/rendering evidence; no latency or real UOA provider throughput claim.' }
  },
}]

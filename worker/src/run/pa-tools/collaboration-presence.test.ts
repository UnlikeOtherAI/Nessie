import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'

import type { CollabPresenceEvent, CollabPresenceLeave } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  agentPresenceClientId,
  announcePageRead,
  createAgentPresencePublisher,
  writingInPage,
} from './collaboration-presence.js'
import { createAgentPresenceRegistry } from './collaboration-presence-registry.js'
import { sectionAtOffset } from './knowledge-document-io.js'
import { createSpreadsheetPresence } from './spreadsheet-presence.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const PAGE = '11111111-1111-4111-8111-111111111111'
const OTHER_PAGE = '55555555-5555-4555-8555-555555555555'
const AGENT = '33333333-3333-4333-8333-333333333333'
const RUN = '44444444-4444-4444-8444-444444444444'
const DANA = '22222222-2222-4222-8222-222222222222'

type Sent = { event: string; pageId: string; data: unknown }

const fakeContext = (options: { failPublish?: boolean; effectiveUserId?: string | null } = {}) => {
  const sent: Sent[] = []
  const presence = createAgentPresenceRegistry({
    prisma: {} as never,
    publish: async (event, input) => { sent.push({ event, pageId: input.pageId, data: input.data }) },
  })
  const context = {
    agentId: AGENT,
    actorContext: {
      actor: { actorType: 'agent', actorId: AGENT },
      actionContext: { effectiveUserId: options.effectiveUserId === undefined ? DANA : options.effectiveUserId },
      tenant: { organizationId: ORG },
    },
    channel: { id: 'channel', organizationId: ORG },
    run: { id: RUN },
    presence,
    prisma: {
      agent: { findFirst: async () => ({ name: 'Forecast Assistant', avatarBackgroundColor: '#16a34a' }) },
      // The door stamps a spreadsheet frame's sheet name from the head.
      spreadsheetHead: { findFirst: async () => ({ pageId: PAGE, sheetNames: ['Sheet1'] }) },
    },
    realtimeTransport: {
      publishDocumentEphemeral: async (pageId: string, _org: string, event: string, data: unknown) => {
        if (options.failPublish) throw new Error('transport down')
        sent.push({ event, pageId, data })
        return { inlined: true }
      },
    },
  } as unknown as BuiltinToolRuntimeContext
  return { context, sent, presence }
}

const frames = (sent: Sent[]) => sent.filter((entry) => entry.event === 'collab.presence')
  .map((entry) => entry.data as CollabPresenceEvent)

describe('the agent presence publisher', () => {
  it('joins, then moves, as the agent acting for its person, on one client per run', async () => {
    const { context, sent } = fakeContext()
    const publisher = createAgentPresencePublisher(context, { resourceId: PAGE, surface: 'document', canWrite: true })
    await publisher.announce({ mode: 'writing', anchor: { kind: 'section', headingText: 'Forecast', ordinal: 0 } })
    await publisher.announce({ mode: 'writing', anchor: null })
    const [join, move] = frames(sent)
    assert.equal(join?.reason, 'join')
    assert.equal(move?.reason, 'move')
    assert.equal(join?.clientId, agentPresenceClientId(RUN))
    assert.deepEqual(join?.participant, {
      type: 'agent', id: AGENT, runId: RUN, actingForUserId: DANA,
      displayName: 'Forecast Assistant', color: '#16a34a',
    })
    assert.deepEqual(join?.location, {
      surface: 'document', resourceId: PAGE, mode: 'writing',
      anchor: { kind: 'section', headingText: 'Forecast', ordinal: 0 },
    })
  })

  it('names nobody it acts for when the run has no person behind it', async () => {
    const { context, sent } = fakeContext({ effectiveUserId: null })
    await createAgentPresencePublisher(context, { resourceId: PAGE, surface: 'document', canWrite: false })
      .announce({ mode: 'reading', anchor: null })
    assert.equal('actingForUserId' in (frames(sent)[0]?.participant ?? {}), false)
  })

  it('heartbeats the last frame every heartbeatMs while the work runs, and stops after', async () => {
    mock.timers.enable({ apis: ['setInterval'] })
    try {
      const { context, sent } = fakeContext()
      const publisher = createAgentPresencePublisher(context, {
        resourceId: PAGE, surface: 'document', canWrite: true, heartbeatMs: 10_000,
      })
      await publisher.announce({ mode: 'writing', anchor: null })
      let finish: () => void = () => undefined
      const work = publisher.heartbeatWhile(() => new Promise<string>((resolve) => { finish = () => resolve('saved') }))
      mock.timers.tick(10_000)
      mock.timers.tick(10_000)
      await new Promise((resolve) => setImmediate(resolve))
      finish()
      assert.equal(await work, 'saved')
      mock.timers.tick(30_000)
      await new Promise((resolve) => setImmediate(resolve))
      assert.deepEqual(frames(sent).map((frame) => frame.reason), ['join', 'heartbeat', 'heartbeat'])
    } finally {
      mock.timers.reset()
    }
  })

  it('settles by keeping the anchor and clearing a spreadsheet draft', async () => {
    const { context, sent } = fakeContext()
    const publisher = createAgentPresencePublisher(context, { resourceId: PAGE, surface: 'spreadsheet', canWrite: true })
    const sheet = createSpreadsheetPresence(publisher, { mode: 'writing', sleep: async () => undefined })
    await sheet.announce({ sheet: 0, selection: { r0: 2, c0: 2, r1: 2, c1: 3 }, rows: [['4', '5']] })
    await sheet.settle({ sheet: 0, selection: { r0: 2, c0: 2, r1: 2, c1: 3 } })
    const sentFrames = frames(sent)
    // Arrival, two drafts, settled.
    assert.deepEqual(sentFrames.map((frame) => frame.detail?.draft?.text ?? null), [null, '4', '5', null])
    for (const frame of sentFrames) {
      assert.equal(frame.location.mode, 'writing')
      assert.equal(frame.location.anchor?.kind, 'cells')
    }
  })

  it('swallows a transport failure: presence never fails the tool call', async () => {
    const { context } = fakeContext({ failPublish: true })
    const publisher = createAgentPresencePublisher(context, { resourceId: PAGE, surface: 'document', canWrite: true })
    await publisher.announce({ mode: 'writing', anchor: null })
    await publisher.settle()
    await publisher.leave()
  })

  it('never announces a write mode without the write grant', async () => {
    const { context, sent } = fakeContext()
    await createAgentPresencePublisher(context, { resourceId: PAGE, surface: 'document', canWrite: false })
      .announce({ mode: 'writing', anchor: null })
    assert.equal(frames(sent).length, 0)
  })

  it('writes in a page around the work, and runs the work alone on a page with no surface', async () => {
    const { context, sent } = fakeContext()
    const document = { id: PAGE, kind: 'file' as const, title: 'Q3 budget.md', latestVersion: null }
    assert.equal(await writingInPage(context, document, null, async () => 'done'), 'done')
    assert.deepEqual(frames(sent).map((frame) => [frame.reason, frame.location.mode]), [['join', 'writing'], ['move', 'writing']])
    const pdf = { id: OTHER_PAGE, kind: 'file' as const, title: 'scan.pdf', latestVersion: null }
    await writingInPage(context, pdf, null, async () => undefined)
    await announcePageRead(context, pdf)
    assert.equal(frames(sent).length, 2)
  })
})

describe('the run presence registry', () => {
  it('leaves every page the run announced on, once, and is idempotent', async () => {
    const { context, sent, presence } = fakeContext()
    await announcePageRead(context, { id: PAGE, kind: 'document', title: 'Q3 budget', latestVersion: null })
    await announcePageRead(context, { id: PAGE, kind: 'document', title: 'Q3 budget', latestVersion: null })
    await announcePageRead(context, { id: OTHER_PAGE, kind: 'spreadsheet', title: 'Numbers', latestVersion: null })
    await presence.leaveAll()
    await presence.leaveAll()
    const leaves = sent.filter((entry) => entry.event === 'collab.presence.leave')
      .map((entry) => entry.data as CollabPresenceLeave)
    assert.deepEqual(leaves.map((leave) => leave.resourceId).sort(), [OTHER_PAGE, PAGE].sort())
    for (const leave of leaves) {
      assert.equal(leave.clientId, agentPresenceClientId(RUN))
      // Stamped with the agent, so receivers drop only this run's own client.
      assert.equal(leave.participantKey, `agent:${AGENT}`)
    }
  })

  it('forgets a page the tool already left', async () => {
    const { context, sent, presence } = fakeContext()
    const publisher = createAgentPresencePublisher(context, { resourceId: PAGE, surface: 'document', canWrite: false })
    await publisher.announce({ mode: 'reading', anchor: null })
    await publisher.leave()
    await presence.leaveAll()
    assert.equal(sent.filter((entry) => entry.event === 'collab.presence.leave').length, 1)
  })

  it('never throws from leaveAll when the transport is down', async () => {
    const registry = createAgentPresenceRegistry({
      prisma: {} as never,
      publish: async () => { throw new Error('down') },
    })
    registry.remember({ organizationId: ORG, resourceId: PAGE, clientId: 'run:x', participantKey: 'agent:x' })
    await registry.leaveAll()
  })
})

describe('sectionAtOffset', () => {
  const markdown = [
    'Intro line',                 // 0
    '# Pricing',                  // 11
    'Price is 4.',
    '## Forecast ##',
    'Q3 grows.',
    '```',
    '# not a heading',
    '```',
    'Still forecast.',
    'Pricing',
    '-------',
    'Second pricing.',
    '# **Pricing**',
    'Third.',
  ].join('\n')
  const at = (needle: string) => markdown.indexOf(needle)

  it('is null above every heading', () => {
    assert.equal(sectionAtOffset(markdown, at('Intro')), null)
  })

  it('names the heading at or above the offset, with its closing hashes removed', () => {
    assert.deepEqual(sectionAtOffset(markdown, at('Price is')), { kind: 'section', headingText: 'Pricing', ordinal: 0 })
    assert.deepEqual(sectionAtOffset(markdown, at('# Pricing')), { kind: 'section', headingText: 'Pricing', ordinal: 0 })
    assert.deepEqual(sectionAtOffset(markdown, at('Q3 grows')), { kind: 'section', headingText: 'Forecast', ordinal: 0 })
  })

  it('ignores a heading inside fenced code', () => {
    assert.deepEqual(sectionAtOffset(markdown, at('Still forecast')), { kind: 'section', headingText: 'Forecast', ordinal: 0 })
  })

  it('counts setext headings and gives a repeated heading its ordinal, inline markup removed', () => {
    assert.deepEqual(sectionAtOffset(markdown, at('Second pricing')), { kind: 'section', headingText: 'Pricing', ordinal: 1 })
    assert.deepEqual(sectionAtOffset(markdown, at('Third')), { kind: 'section', headingText: 'Pricing', ordinal: 2 })
  })

  it('bounds the heading text', () => {
    const long = `# ${'x'.repeat(500)}\nbody`
    assert.equal(sectionAtOffset(long, long.indexOf('body'))?.headingText.length, 120)
  })
})

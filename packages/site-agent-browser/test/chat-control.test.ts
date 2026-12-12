import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readEmbedMessage, SITE_AGENT_EMBED_PROTOCOL } from '../src/embed-contract.js'
import { createHostChat } from '../src/chat-host.js'
import { createFrameChat } from '../src/chat-frame.js'
import type { ChatControl } from '../src/chat-contract.js'

const id = '22222222-2222-4222-8222-222222222222'
const header = { protocol: SITE_AGENT_EMBED_PROTOCOL, channelId: id, instanceId: id, epoch: id, sequence: 1 }

test('chat management accepts only the bounded command, state and summary vocabulary', () => {
  assert.ok(readEmbedMessage({ ...header, type: 'chat-command', requestId: id, command: { action: 'list' } }))
  for (const command of [{ action: 'approve', conversationId: id }, { action: 'open', conversationId: 'other' },
    { action: 'stop', url: 'https://other.test' }]) {
    assert.equal(readEmbedMessage({ ...header, type: 'chat-command', requestId: id, command }), null)
  }
  assert.equal(readEmbedMessage({ ...header, type: 'chat-state', state: {
    conversationId: null, busy: false, targetLocked: false, unreadCount: -1,
  } }), null)
  assert.equal(readEmbedMessage({ ...header, type: 'chat-result', requestId: id, result: {
    ok: true, conversations: [{ id, title: 'Chat', updatedAt: new Date().toISOString(), activityVersion: 1, readVersion: 2 }],
  } }), null)
})

test('one page presentation spans a turn and is restored on release', async () => {
  let releases = 0
  const hostMessages: ChatControl[] = []
  const frameMessages: ChatControl[] = []
  const host = createHostChat((message) => {
    hostMessages.push(message); queueMicrotask(() => frame.receive(message))
  }, () => true)
  const frame = createFrameChat((message) => {
    frameMessages.push(message); queueMicrotask(() => host.receive(message))
  }, () => true)
  host.setPagePresentation(async () => () => { releases += 1 })
  const controller = new AbortController()
  const release = await frame.acquirePage(controller.signal)
  assert.equal(hostMessages.filter((message) => message.type === 'page-presented').length, 1)
  assert.equal(releases, 0)
  release(); release()
  await Promise.resolve()
  assert.equal(releases, 1)
  assert.equal(frameMessages.filter((message) => message.type === 'release-page').length, 1)
  host.dispose(); frame.dispose()
})

test('cancel during layout commit restores once and never grants page execution', async () => {
  let finish!: (restore: () => void) => void
  let releases = 0
  const sent: ChatControl[] = []
  const host = createHostChat((message) => sent.push(message), () => true)
  host.setPagePresentation(() => new Promise((resolve) => { finish = resolve }))
  host.receive({ type: 'present-page', requestId: id })
  await Promise.resolve()
  host.receive({ type: 'release-page', requestId: id })
  finish(() => { releases += 1 })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(releases, 1)
  assert.equal(sent.some((message) => message.type === 'page-presented' && message.ok), false)
  host.dispose()
})

test('management works without visible page tools and disposal resolves pending calls', async () => {
  let sent: ChatControl | undefined
  const host = createHostChat((message) => { sent = message }, () => true)
  const result = host.command({ action: 'list' })
  assert.equal(sent?.type, 'chat-command')
  host.dispose()
  assert.deepEqual(await result, { ok: false })
  assert.deepEqual(await host.command({ action: 'new' }), { ok: false })
})

test('mounted product execution requires a presentation adapter and revocation retires its lease', async () => {
  let restored=0, retired=0, revoked=0
  const host=createHostChat((message)=>queueMicrotask(()=>frame.receive(message)),()=>true,
    {required:true,onRelease:()=>{retired+=1}})
  const frame=createFrameChat((message)=>queueMicrotask(()=>host.receive(message)),()=>true)
  frame.subscribeRevocation(()=>{revoked+=1})
  assert.equal(host.canExecute(),false)
  await assert.rejects(frame.acquirePage(new AbortController().signal),/page_unavailable/)
  host.setPagePresentation(async()=>()=>{restored+=1})
  const release=await frame.acquirePage(new AbortController().signal)
  assert.equal(host.canExecute(),true)
  host.setPagePresentation(undefined)
  await new Promise((resolve)=>setImmediate(resolve))
  assert.equal(host.canExecute(),false)
  assert.equal(frame.isPresenting(),false)
  assert.equal(restored,1)
  assert.equal(retired,1)
  assert.equal(revoked,1)
  release()
  assert.equal(restored,1)
  host.dispose();frame.dispose()
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  advancePhoneNavigationStack,
  committedPhoneNavigationRoute,
  createPhoneNavigationStack,
  currentPhoneNavigationEntry,
  dropPhoneNavigationEntriesAboveCurrent,
  hasPhoneNavigationStage,
  popPhoneNavigationStage,
  pushPhoneNavigationStage,
  refreshPhoneNavigationRoute,
  type PhoneNavigationStack,
} from '../src/layouts/admin-shell/phone-navigation-stack'

type Stack = PhoneNavigationStack<string>

const stackAt = (...pathnames: string[]): Stack => {
  const [first, ...rest] = pathnames
  assert.ok(first, 'stackAt needs at least one route')
  let stack = createPhoneNavigationStack(first, `payload:${first}`)
  for (const pathname of rest) {
    stack = advancePhoneNavigationStack(stack, pathname, `payload:${pathname}`)
  }
  return stack
}

const keys = (stack: Stack): string[] => stack.entries.map((entry) => entry.key)
const layers = (stack: Stack): string[] => stack.entries.map((entry) => entry.layerKey)

test('a cold deep link seeds exactly one entry at its semantic depth', () => {
  const stack = stackAt('/channels/channel_a/info/members/add')
  assert.equal(stack.entries.length, 1)
  assert.equal(stack.currentIndex, 0)
  assert.equal(currentPhoneNavigationEntry(stack).key, 'channels:channel')
  assert.equal(currentPhoneNavigationEntry(stack).depth, 3)
})

test('a forward push preserves the exact live lower entry', () => {
  const root = stackAt('/channels')
  const pushed = advancePhoneNavigationStack(
    root,
    '/channels/channel_a',
    'payload:/channels/channel_a',
  )
  assert.deepEqual(keys(pushed), ['root:channels:/channels', 'channels:channel'])
  assert.deepEqual(layers(pushed), [
    'channels:0:root:channels:/channels',
    'channels:1:channels:channel',
  ])
  assert.equal(pushed.currentIndex, 1)
  assert.equal(pushed.entries[0], root.entries[0])
  assert.equal(pushed.entries[0]?.payload, 'payload:/channels')
})

test('deeper pushes keep each lower route even when the screen key repeats', () => {
  const stack = stackAt(
    '/channels',
    '/channels/channel_a',
    '/channels/channel_a/info/members',
    '/channels/channel_a/info/members/add',
  )
  assert.deepEqual(keys(stack), [
    'root:channels:/channels',
    'channels:channel',
    'channels:channel',
    'channels:channel',
  ])
  assert.deepEqual(layers(stack), [
    'channels:0:root:channels:/channels',
    'channels:1:channels:channel',
    'channels:2:channels:channel',
    'channels:3:channels:channel',
  ])
  assert.equal(stack.currentIndex, 3)
})

test('a new push after Back replaces the released target-depth entry', () => {
  const atA = stackAt('/channels', '/channels/channel_a')
  const back = advancePhoneNavigationStack(atA, '/channels', 'payload:root-refreshed')
  const cleaned = dropPhoneNavigationEntriesAboveCurrent(back)
  const atB = advancePhoneNavigationStack(
    cleaned,
    '/channels/channel_b',
    'payload:/channels/channel_b',
  )
  assert.deepEqual(keys(atB), ['root:channels:/channels', 'channels:channel'])
  assert.equal(atB.currentIndex, 1)
  assert.equal(atB.entries[0]?.payload, 'payload:root-refreshed')
  assert.equal(atB.entries[1]?.pathname, '/channels/channel_b')
})

test('same-depth routes refresh one stable layer without growing the stack', () => {
  const atA = stackAt('/channels', '/channels/channel_a')
  const atB = advancePhoneNavigationStack(
    atA,
    '/channels/channel_b',
    'payload:/channels/channel_b',
  )
  assert.equal(atB.entries.length, 2)
  assert.equal(atB.entries[1]?.key, 'channels:channel')
  assert.equal(atB.entries[1]?.layerKey, atA.entries[1]?.layerKey)
  assert.equal(atB.entries[1]?.payload, 'payload:/channels/channel_b')

  const project = stackAt('/projects', '/projects/project_a/board')
  const docs = advancePhoneNavigationStack(
    project,
    '/projects/project_a/docs',
    'payload:docs',
  )
  assert.equal(docs.entries.length, 2)
  assert.equal(docs.entries[1]?.key, 'projects:project')
  assert.equal(docs.entries[1]?.layerKey, project.entries[1]?.layerKey)
})

test('Back targets the retained layer, refreshes its route payload, and keeps outgoing DOM', () => {
  const detail = stackAt('/channels', '/channels/channel_a')
  const retainedLayerKey = detail.entries[0]?.layerKey
  const back = advancePhoneNavigationStack(detail, '/channels', 'payload:new-root')
  assert.equal(back.currentIndex, 0)
  assert.deepEqual(keys(back), ['root:channels:/channels', 'channels:channel'])
  assert.equal(back.entries[0]?.layerKey, retainedLayerKey)
  assert.equal(back.entries[0]?.payload, 'payload:new-root')
  assert.equal(back.entries[1]?.payload, 'payload:/channels/channel_a')
  assert.equal(committedPhoneNavigationRoute(back).pathname, '/channels')
})

test('thread Back retains the live conversation until its slide-out completes', () => {
  const thread = stackAt(
    '/channels',
    '/channels/channel_a',
    '/channels/channel_a/threads/thread_a/replies/message_a',
  )
  assert.equal(thread.currentIndex, 2)
  assert.deepEqual(keys(thread), [
    'root:channels:/channels',
    'channels:channel',
    'channels:channel',
  ])
  assert.deepEqual(layers(thread), [
    'channels:0:root:channels:/channels',
    'channels:1:channels:channel',
    'channels:2:channels:channel',
  ])

  const back = advancePhoneNavigationStack(
    thread,
    '/channels/channel_a',
    'payload:conversation-refreshed',
  )
  assert.equal(back.currentIndex, 1)
  assert.equal(back.entries.length, 3)
  assert.equal(back.entries[1]?.payload, 'payload:conversation-refreshed')
  assert.equal(back.entries[2]?.pathname, '/channels/channel_a/threads/thread_a/replies/message_a')
  assert.deepEqual(dropPhoneNavigationEntriesAboveCurrent(back).entries.map((entry) => entry.pathname), [
    '/channels',
    '/channels/channel_a',
  ])
})

test('Back across levels retains the outgoing chain until cleanup', () => {
  const deep = stackAt(
    '/channels',
    '/channels/channel_a',
    '/channels/channel_a/info/members',
    '/channels/channel_a/info/members/add',
  )
  const back = advancePhoneNavigationStack(deep, '/channels', 'payload:root')
  assert.equal(back.currentIndex, 0)
  assert.equal(back.entries.length, 4)
  const cleaned = dropPhoneNavigationEntriesAboveCurrent(back)
  assert.deepEqual(keys(cleaned), ['root:channels:/channels'])
  assert.equal(cleaned.currentIndex, 0)
  assert.equal(dropPhoneNavigationEntriesAboveCurrent(cleaned), cleaned)
})

test('a same-route render refreshes only the current payload', () => {
  const detail = stackAt('/channels', '/channels/channel_a')
  const refreshed = advancePhoneNavigationStack(
    detail,
    '/channels/channel_a',
    'payload:rerendered',
  )
  assert.equal(refreshed.entries[1]?.payload, 'payload:rerendered')
  assert.equal(refreshed.entries[0]?.payload, 'payload:/channels')
})

test('cross-section navigation resets to one fresh stack', () => {
  const detail = stackAt('/channels', '/channels/channel_a')
  const reset = advancePhoneNavigationStack(detail, '/projects', 'payload:/projects')
  assert.deepEqual(keys(reset), ['root:projects:/projects'])
  assert.equal(reset.currentIndex, 0)
})

test('Back from a cold deep link never fabricates an unseen predecessor', () => {
  const cold = stackAt('/channels/channel_a/info/members/add')
  const parent = advancePhoneNavigationStack(
    cold,
    '/channels/channel_a/info/members',
    'payload:members',
  )
  assert.equal(parent.entries.length, 1)
  assert.equal(parent.currentIndex, 0)
  assert.equal(parent.entries[0]?.depth, 2)
  assert.equal(parent.entries[0]?.payload, 'payload:members')
})

// A conversation's Details are one screen: General at `/info`, People at
// `/info/members`. Switching between them is a section switch — it refreshes
// the one layer in place, and never pushes a screen or grows the stack.
test('a Details section switch refreshes one layer in place', () => {
  const details = stackAt('/channels', '/channels/channel_a', '/channels/channel_a/info')
  const people = advancePhoneNavigationStack(details, '/channels/channel_a/info/members', 'payload:people')
  assert.equal(people.entries.length, 3)
  assert.equal(people.currentIndex, 2)
  assert.equal(people.entries[2]?.layerKey, details.entries[2]?.layerKey)
  assert.equal(people.entries[2]?.payload, 'payload:people')
})

// The registry is total, so compose is a screen like any other: it swaps in
// place beside a conversation (same depth) rather than being refused. Only a
// path with no row at all — which the totality lint makes impossible for a
// real route — still throws.
test('compose swaps in place beside a conversation; an unclassified path is still refused', () => {
  const detail = stackAt('/channels', '/channels/channel_a')
  const compose = advancePhoneNavigationStack(detail, '/channels/new', 'payload:compose')
  assert.equal(compose.currentIndex, 1)
  assert.equal(compose.entries.length, 2)
  assert.equal(compose.entries[1]?.payload, 'payload:compose')
  assert.equal(compose.entries[0]?.pathname, '/channels')

  assert.throws(
    () => advancePhoneNavigationStack(detail, '/totally/unknown', 'payload:unknown'),
    /cannot classify/,
  )
})

test('a re-render of the returning screen during a Back keeps the outgoing screen mounted', () => {
  // Back from the conversation to the list: the conversation stays retained
  // above the (now current) list until the animation releases it.
  const back = stackAt('/channels', '/channels/channel_a', '/channels')
  assert.equal(back.currentIndex, 0)
  assert.equal(back.entries.length, 2)
  // The list's own data settling re-renders the same route mid-transition.
  const settled = advancePhoneNavigationStack(back, '/channels', 'payload:/channels#2')
  assert.equal(settled.currentIndex, 0)
  assert.deepEqual(layers(settled), layers(back), 'the outgoing conversation is still retained')
  assert.equal(settled.entries[0]?.payload, 'payload:/channels#2')
  assert.equal(settled.entries[1], back.entries[1])
  // A sibling swap at the same depth still releases what was above it.
  const swapped = advancePhoneNavigationStack(
    stackAt('/channels', '/channels/channel_a', '/channels/channel_a/info', '/channels/channel_a'),
    '/channels/channel_b',
    'payload:/channels/channel_b',
  )
  assert.deepEqual(keys(swapped), ['root:channels:/channels', 'channels:channel'])
  assert.equal(swapped.entries.length, 2)
})

test('a nested stage is an entry one depth above its route, keyed by id, and pops beneath itself', () => {
  const detail = stackAt('/channels', '/channels/channel_a')
  const withStage = pushPhoneNavigationStage(detail, 'document', 'payload:document')
  assert.deepEqual(keys(withStage), ['root:channels:/channels', 'channels:channel', 'stage:document'])
  assert.equal(withStage.currentIndex, 2)
  assert.equal(currentPhoneNavigationEntry(withStage).depth, 2)
  assert.equal(currentPhoneNavigationEntry(withStage).pathname, '/channels/channel_a')
  assert.equal(currentPhoneNavigationEntry(withStage).layerKey, 'channels:2:stage:document')
  assert.equal(hasPhoneNavigationStage(withStage, 'document'), true)
  // Re-asserting an open stage changes nothing.
  assert.equal(pushPhoneNavigationStage(withStage, 'document', 'again'), withStage)
  // The committed route is still the route beneath.
  assert.equal(committedPhoneNavigationRoute(withStage).pathname, '/channels/channel_a')

  const popped = popPhoneNavigationStage(withStage, 'document')
  assert.equal(popped.currentIndex, 1)
  assert.equal(popped.entries.length, 3, 'the stage stays retained until the animation releases it')
  assert.equal(dropPhoneNavigationEntriesAboveCurrent(popped).entries.length, 2)
  assert.equal(popPhoneNavigationStage(popped, 'document'), popped)
})

test('a same-route re-render refreshes the route beneath its stages and keeps them', () => {
  const stack = pushPhoneNavigationStage(
    pushPhoneNavigationStage(stackAt('/channels', '/channels/channel_a'), 'folder', 'p:folder'),
    'document',
    'p:document',
  )
  const refreshed = refreshPhoneNavigationRoute(stack, 'payload:/channels/channel_a#2')
  assert.equal(refreshed.currentIndex, 3)
  assert.deepEqual(keys(refreshed), keys(stack))
  assert.equal(refreshed.entries[1]?.payload, 'payload:/channels/channel_a#2')
  assert.equal(refreshed.entries[2], stack.entries[2])
  assert.equal(refreshed.entries[3], stack.entries[3])
})

test('a route pushed over open stages returns to the topmost stage on Back', () => {
  const stack = pushPhoneNavigationStage(stackAt('/channels', '/channels/channel_a'), 'document', 'p:document')
  const deeper = advancePhoneNavigationStack(stack, '/channels/channel_a/info', 'p:info')
  assert.deepEqual(keys(deeper), ['root:channels:/channels', 'channels:channel', 'stage:document', 'channels:channel'])
  assert.equal(deeper.currentIndex, 3)
  const back = advancePhoneNavigationStack(deeper, '/channels/channel_a', 'p:channel_a#2')
  assert.equal(back.currentIndex, 2, 'Back lands on the document stage, not the list beneath it')
  assert.equal(back.entries[1]?.payload, 'p:channel_a#2')
  assert.equal(back.entries.length, 4, 'the outgoing info screen is retained for its slide')
})

test('Docs item addresses retain stage order within one owner and release it when the owner changes', () => {
  for (const [owner, otherOwner] of [
    ['/knowledge-base/spaces/s', '/knowledge-base/spaces/other'],
    ['/knowledge-base/agents/a', '/knowledge-base/agents/other'],
    ['/projects/p/docs/spaces/s', '/projects/p/docs/spaces/other'],
  ]) {
    const folder = `${owner}/items/f`
    const document = `${folder}/d`
    const stack = pushPhoneNavigationStage(
      pushPhoneNavigationStage(stackAt(folder), 'folder', 'folder payload'),
      'document', 'document payload',
    )
    const opened = advancePhoneNavigationStack(stack, document, 'document route payload')
    assert.deepEqual(keys(opened), keys(stack))
    assert.equal(opened.currentIndex, stack.currentIndex)
    assert.equal(committedPhoneNavigationRoute(opened).pathname, document)
    assert.equal(opened.entries[1], stack.entries[1])
    assert.equal(opened.entries[2], stack.entries[2])
    const back = advancePhoneNavigationStack(popPhoneNavigationStage(opened, 'document'), folder, 'folder route payload')
    assert.equal(currentPhoneNavigationEntry(back).key, 'stage:folder')
    assert.equal(committedPhoneNavigationRoute(back).pathname, folder)
    const switched = advancePhoneNavigationStack(opened, `${otherOwner}/items/d`, 'other owner')
    assert.equal(hasPhoneNavigationStage(switched, 'folder'), false)
    assert.equal(hasPhoneNavigationStage(switched, 'document'), false)
  }
})

test('with a seed, a fresh stack carries the parent chain as render-only entries beneath the route', () => {
  const seed = (pathname: string) => `seed:${pathname}`
  const cold = createPhoneNavigationStack('/channels/channel_a/info', 'payload:info', 'single', seed)
  assert.deepEqual(cold.entries.map((entry) => entry.pathname), ['/channels', '/channels/channel_a', '/channels/channel_a/info'])
  assert.deepEqual(cold.entries.map((entry) => entry.payload), ['seed:/channels', 'seed:/channels/channel_a', 'payload:info'])
  assert.equal(cold.currentIndex, 2)
  // Back replaces to the parent: the retained seeded layer is found by
  // identity and refreshed with the route's own children.
  const back = advancePhoneNavigationStack(cold, '/channels/channel_a', 'payload:channel_a', 'single', seed)
  assert.equal(back.currentIndex, 1)
  assert.equal(back.entries[1]?.payload, 'payload:channel_a')
  assert.equal(back.entries.length, 3, 'the outgoing info screen is retained for its slide')
  // A section change seeds again.
  // A section change seeds the origin the person came from beneath the route.
  const elsewhere = advancePhoneNavigationStack(cold, '/admin/agents/a1', 'payload:agent', 'single', seed)
  assert.deepEqual(elsewhere.entries.map((entry) => entry.pathname), ['/channels/channel_a/info', '/admin/agents/a1'])
  // Without a seed a cold start is a single entry, as before.
  assert.equal(createPhoneNavigationStack('/channels/channel_a/info', 'p').entries.length, 1)
})

test('a push that crosses sections seeds its origin beneath the route, where Back pops to', () => {
  const seed = (pathname: string) => `seed:${pathname}`
  const project = createPhoneNavigationStack('/projects/p1', 'payload:project', 'single', seed)
  const channel = advancePhoneNavigationStack(project, '/channels/c1', 'payload:channel', 'single', seed)
  assert.deepEqual(channel.entries.map((entry) => entry.pathname), ['/projects/p1', '/channels/c1'])
  assert.equal(channel.entries[0]?.payload, 'seed:/projects/p1')
  assert.equal(channel.currentIndex, 1)
  // A real cold start into the same route seeds the registry chain instead.
  const cold = createPhoneNavigationStack('/channels/c1', 'payload:channel', 'single', seed)
  assert.deepEqual(cold.entries.map((entry) => entry.pathname), ['/channels', '/channels/c1'])
})

test('a tree-menu conversation keeps the menu as its swipe underlay on every layout', () => {
  const seed = (pathname: string) => `seed:${pathname}`
  const conversation = '/channels/c1/threads/t1'
  for (const layout of ['single', 'split'] as const) {
    for (const start of ['/admin/agents/a1', '/channels/c1', '/channels/c2/threads/t2']) {
      const from = createPhoneNavigationStack(start, `payload:${start}`, layout, seed)
      const opened = advancePhoneNavigationStack(from, conversation, 'payload:thread', layout, seed, '/channels')
      assert.deepEqual(opened.entries.map((entry) => entry.pathname),
        layout === 'single' ? ['/channels', conversation] : [conversation])
      if (layout === 'single') assert.equal(opened.entries[0]?.payload, 'seed:/channels')
      const returned = advancePhoneNavigationStack(opened, '/channels', 'payload:menu', layout, seed)
      assert.equal(returned.currentIndex, 0)
      assert.equal(returned.entries[0]?.payload, 'payload:menu')
      const reopened = advancePhoneNavigationStack(
        createPhoneNavigationStack(conversation, 'payload:thread', layout, seed),
        conversation, 'payload:thread-again', layout, seed, '/channels',
      )
      assert.deepEqual(reopened.entries.map((entry) => entry.pathname),
        layout === 'single' ? ['/channels', conversation] : [conversation])
    }
  }
})


test('a reply flow retains the same-depth mail thread and returns to its captured layer', () => {
  const thread = '/mail/gmail/account/threads/thread'
  const compose = '/mail/gmail/account/compose'
  const opened = advancePhoneNavigationStack(createPhoneNavigationStack(thread, 'thread payload'), compose, 'compose payload')
  assert.equal(opened.entries.length, 2)
  assert.equal(opened.entries[0]?.pathname, thread)
  assert.equal(opened.entries[0]?.payload, 'thread payload')
  const returned = advancePhoneNavigationStack(opened, thread, 'updated thread payload')
  assert.equal(returned.currentIndex, 0)
  assert.equal(returned.entries[1]?.pathname, compose, 'outgoing flow survives until its Back transition settles')
})

test('Back onto a retained origin screen returns to its layer rather than pushing a second copy', () => {
  // The conversation is `parent: 'origin'`; Customer details is its nested
  // child. Back must land on the conversation layer that holds the draft.
  const conversation = '/comms/conversations/conversation_a'
  const details = stackAt('/comms', '/comms/inbox', conversation, `${conversation}/client`)
  assert.equal(details.currentIndex, 3)
  const conversationLayer = details.entries[2]?.layerKey
  const back = advancePhoneNavigationStack(details, conversation, 'payload:conversation-refreshed')
  assert.equal(back.currentIndex, 2)
  assert.equal(back.entries.length, 4, 'Customer details stays retained until its slide-out completes')
  assert.equal(back.entries[2]?.layerKey, conversationLayer)
  assert.equal(back.entries[2]?.payload, 'payload:conversation-refreshed')
  assert.equal(new Set(layers(back)).size, back.entries.length, 'two layers share one React key')
  assert.deepEqual(dropPhoneNavigationEntriesAboveCurrent(back).entries.map((entry) => entry.pathname), [
    '/comms',
    '/comms/inbox',
    conversation,
  ])
})

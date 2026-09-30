import assert from 'node:assert/strict'
import test from 'node:test'

import {
  publishScreenBar,
  resetScreenBars,
  sameScreenBar,
  screenBarFor,
  setLayerFallback,
  unpublishScreenBar,
  performScreenBarAction,
  performScreenBarBack,
  type PublishedBar,
} from '../src/navigation/screen-bar'

const bar = (title: string, backLabel: string | null = null): PublishedBar => ({
  bar: { title, subtitle: null, leading: backLabel === null ? null : { kind: 'back', label: backLabel }, items: [] },
  onBack: backLabel === null ? null : () => undefined, handlers: {},
})

const CHANNEL = 'channels:2:channels:channel'

test('a layer holds a stack of publishers, and the topmost one is the bar', () => {
  resetScreenBars()
  // The shape of a reply thread on a phone: the channel's own header and a
  // full-screen thread drawn over it, both in one layer. Keyed as a slot,
  // last-writer-wins would put the channel's title over the thread.
  publishScreenBar(CHANNEL, 'channel-header', bar('#design', 'Channels'))
  publishScreenBar(CHANNEL, 'thread-overlay', bar('Thread', 'Back'))
  assert.equal(screenBarFor(CHANNEL)?.bar.title, 'Thread')

  unpublishScreenBar(CHANNEL, 'thread-overlay')
  assert.equal(screenBarFor(CHANNEL)?.bar.title, '#design')
})

test('a re-publish updates in place and never climbs over the overlay above it', () => {
  resetScreenBars()
  publishScreenBar(CHANNEL, 'channel-header', bar('#design', 'Channels'))
  publishScreenBar(CHANNEL, 'thread-overlay', bar('Thread', 'Back'))

  // The channel header re-renders constantly under an open overlay — presence,
  // unread counts, call state. A publisher that removed and re-appended itself
  // would take the top and put the channel's title back over the thread.
  publishScreenBar(CHANNEL, 'channel-header', bar('#design (2 unread)', 'Channels'))
  assert.equal(screenBarFor(CHANNEL)?.bar.title, 'Thread')

  unpublishScreenBar(CHANNEL, 'thread-overlay')
  assert.equal(screenBarFor(CHANNEL)?.bar.title, '#design (2 unread)')
})

test('a re-publish replaces the handlers even when nothing visible changed', () => {
  resetScreenBars()
  let ran = 'none'
  publishScreenBar(CHANNEL, 'h', { ...bar('#design', 'Channels'), onBack: () => { ran = 'first' } })
  publishScreenBar(CHANNEL, 'h', { ...bar('#design', 'Channels'), onBack: () => { ran = 'second' } })
  performScreenBarBack(CHANNEL)
  // Identical to look at, so no notification is posted — but the closure is
  // this render's, not the first one's.
  assert.equal(ran, 'second')
})

test('bars are keyed by layer, so a channel and its Details routes do not collide', () => {
  resetScreenBars()
  // Both are `channels:channel` by the classifier's key and both are alive in
  // the stack; only the depth in `layerKey` tells them apart.
  publishScreenBar('channels:2:channels:channel', 'a', bar('#design', 'Channels'))
  publishScreenBar('channels:3:channels:channel', 'b', bar('Add people', 'Back to People'))
  assert.equal(screenBarFor('channels:2:channels:channel')?.bar.title, '#design')
  assert.equal(screenBarFor('channels:3:channels:channel')?.bar.title, 'Add people')
})

test('a stage fallback shows only while nothing in the layer has published', () => {
  resetScreenBars()
  const stage = 'dashboards:2:stage:dashboard:add-widget'
  setLayerFallback(stage, bar('Add widget', 'Back to dashboard'))
  assert.equal(screenBarFor(stage)?.bar.title, 'Add widget')

  // A stage that does draw a header wins: its children publish before the
  // stage's own effect runs, which is exactly why this is a fallback and not
  // an ordinary publish.
  publishScreenBar(stage, 'panel-header', bar('Widgets', 'Back'))
  assert.equal(screenBarFor(stage)?.bar.title, 'Widgets')

  unpublishScreenBar(stage, 'panel-header')
  assert.equal(screenBarFor(stage)?.bar.title, 'Add widget')
  setLayerFallback(stage, null)
  assert.equal(screenBarFor(stage), null)
})

test('an unknown or absent layer has no bar rather than a stale one', () => {
  resetScreenBars()
  publishScreenBar(CHANNEL, 'h', bar('#design', 'Channels'))
  assert.equal(screenBarFor('channels:0:root:channels:/channels'), null)
  assert.equal(screenBarFor(null), null)
  unpublishScreenBar(CHANNEL, 'h')
  assert.equal(screenBarFor(CHANNEL), null)
})

test('sameScreenBar compares what is drawn, not the handlers behind it', () => {
  const left = bar('#design', 'Channels').bar
  assert.equal(sameScreenBar(left, bar('#design', 'Channels').bar), true)
  assert.equal(sameScreenBar(left, bar('#design', 'Back').bar), false)
  assert.equal(sameScreenBar(left, bar('#release', 'Channels').bar), false)
  assert.equal(sameScreenBar(left, bar('#design').bar), false)
  assert.equal(sameScreenBar(null, left), false)
  assert.equal(sameScreenBar(null, null), true)
})


test('a tap names its layer so outgoing and incoming bars can share an item ID', () => {
  resetScreenBars()
  const ran: string[] = []
  const withItem = (name: string): PublishedBar => ({
    ...bar(name, 'Back'),
    bar: { ...bar(name).bar, leading: { kind: 'back', label: 'Back' }, items: [{
      id: 'edit', kind: 'button', label: 'Edit', icon: null, accessibilityLabel: null,
      priority: 100, primary: true, disabled: false, selected: false, submit: false,
      tone: null, badge: null, collapse: 'auto',
    }] },
    handlers: { edit: () => { ran.push(name) } },
    onBack: () => { ran.push(`back:${name}`) },
  })
  const outgoing = 'channels:1:outgoing'
  const incoming = 'channels:2:incoming'
  publishScreenBar(outgoing, 'old', withItem('old'))
  publishScreenBar(incoming, 'new', withItem('new'))
  performScreenBarAction(outgoing, 'edit')
  performScreenBarAction(incoming, 'edit')
  performScreenBarBack(outgoing)
  assert.deepEqual(ran, ['old', 'new', 'back:old'])
  const updated = withItem('newest')
  updated.bar.items[0]!.disabled = true
  publishScreenBar(incoming, 'new', updated)
  performScreenBarAction(incoming, 'edit')
  performScreenBarAction(incoming, 'unknown')
  unpublishScreenBar(outgoing, 'old')
  performScreenBarAction(outgoing, 'edit')
  performScreenBarBack(outgoing)
  assert.deepEqual(ran, ['old', 'new', 'back:old'])
})

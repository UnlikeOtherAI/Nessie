import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, useLocation } from 'react-router-dom'

import {
  CHANNEL_TABS,
  RETIRED_CHANNEL_TABS,
  type ChannelTab,
} from '../src/components/features/channels/channel-tabs'
import { useTabParam } from '../src/navigation/useTabParam'

/**
 * An old link to a conversation's Agent section (`?tab=agent`). The section is
 * gone; the link must still open the conversation on the section it opens on
 * anyway, with nothing blank and nothing rewritten.
 *
 * `useChannelTab` reads `?tab=` with exactly this call, and its fallback and
 * reset act only on a section that is listed but unavailable. A retired value
 * is not listed, so the read below is the whole of what such a link does.
 */
const Probe = ({ openingTab }: { openingTab: ChannelTab }) => {
  const [active] = useTabParam('tab', CHANNEL_TABS, openingTab)
  const location = useLocation()
  return createElement('output', null, `${active}|${location.pathname}${location.search}`)
}

const open = (address: string, openingTab: ChannelTab = 'messages'): string =>
  renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [address] },
    createElement(Probe, { openingTab })))

test('an old ?tab=agent link opens the conversation on Messages and stays where it was sent', () => {
  for (const retired of RETIRED_CHANNEL_TABS) {
    const address = `/channels/c1?tab=${retired}`
    assert.equal(open(address), `<output>messages|${address}</output>`)
    const inConversation = `/channels/c1/threads/t1?tab=${retired}`
    assert.equal(open(inConversation), `<output>messages|${inConversation}</output>`)
  }
})

test('where an agent DM opens on its list of conversations, so does the old link', () => {
  // A phone in Classic: the DM's home opens on Conversations, and a link that
  // names no section the DM has opens there too.
  assert.equal(open('/channels/c1?tab=agent', 'conversations'),
    '<output>conversations|/channels/c1?tab=agent</output>')
})

test('the sections a conversation still has keep their addresses', () => {
  assert.equal(open('/channels/c1?tab=to-dos'), '<output>to-dos|/channels/c1?tab=to-dos</output>')
  assert.equal(open('/channels/c1?tab=triggers'), '<output>triggers|/channels/c1?tab=triggers</output>')
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useResolveReactorName } from '../src/components/features/channels/useResolveReactorName'
import type { FeedItem } from '../src/components/features/channels/channel-feed'
import type { MessageReaction, ThreadMessageRecord, UserRecord } from '../src/lib/api-client'

const renderName = (author: ThreadMessageRecord['author']) => {
  const Probe = () => {
    const resolve = useResolveReactorName({ agentById: new Map(), agentMap: new Map(), assistantFallbackName: 'Agent',
      channelUsers: [{ id: 'author', displayName: 'Stale directory' } as UserRecord],
      feedItems: [{ kind: 'message', message: { userId: 'author', author } }] as FeedItem[],
      meUserId: 'viewer', personalAssistantPresenceByIdentity: new Map() })
    return createElement('span', null, resolve({ userId: 'author' } as MessageReaction))
  }
  return renderToStaticMarkup(createElement(Probe))
}

test('an authoritative null author name clears the stale reactor directory label', () => {
  assert.equal(renderName({ id: 'author', displayName: null, avatarAvailable: false }), '<span>Someone</span>')
  assert.equal(renderName({ id: 'author', displayName: 'Canonical former member', avatarAvailable: false }),
    '<span>Canonical former member</span>')
})

test('absent optimistic author metadata keeps the available local reactor directory label', () => {
  assert.equal(renderName(undefined), '<span>Stale directory</span>')
})

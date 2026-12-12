import type { Surface } from '../../navigation/page-types'

const ROOT = '/family/chat'
const toChat = () => ({ label: 'Back to chats', pathname: ROOT })

/**
 * Family Chat's screens in the navigation registry
 * (docs/navigation/overview.md §1, §4), specific before generic.
 *
 * Wider than a phone, the list and the open chat are one page, so every screen
 * under the root is `splitInline`: it classifies as the root's screen and
 * nothing pushes. On a phone each is a screen of its own, pushed over the list,
 * so the chat on screen is always the address, never component state.
 */
export const familyChatSurfaces: Surface[] = [
  {
    // New chat is a dialog over the list wider than a phone, a screen on one.
    depth: 1,
    identityOf: () => 'new-chat',
    keyScope: () => 'family-chat',
    parentOf: toChat,
    pattern: /^\/family\/chat\/new$/,
    root: ROOT,
    section: 'family-chat',
    splitInline: true,
    type: 'nested',
  },
  {
    // A reply thread is a full phone screen over its chat.
    intent: { state: ['message'] },
    depth: 2,
    fillsViewport: true,
    identityOf: (match) => `chat:${match[1]}`,
    keyScope: () => 'family-chat',
    parentOf: (match) => ({ label: 'Back to chat', pathname: `${ROOT}/${match[1]}` }),
    pattern: /^\/family\/chat\/([^/]+)\/threads\/([^/]+)\/replies\/([^/]+)$/,
    root: ROOT,
    section: 'family-chat',
    splitInline: true,
    type: 'nested',
  },
  {
    // One chat: a fixed header, a scrolling feed and the composer at the bottom.
    depth: 1,
    fillsViewport: true,
    identityOf: (match) => `chat:${match[1]}`,
    intent: { consume: ['messageId'], state: ['message'] },
    keyScope: () => 'family-chat',
    parentOf: toChat,
    // `new` is New chat, the row above, never a chat id.
    pattern: /^\/family\/chat\/(?!new$)([^/]+)$/,
    root: ROOT,
    section: 'family-chat',
    splitInline: true,
    type: 'nested',
  },
  { depth: 0, pattern: /^\/family\/chat$/, root: ROOT, section: 'family-chat', type: 'root' },
]

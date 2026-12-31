import type { Surface } from './page-types'
import { createChannelsInboxSurfaces } from './connected-mail-surfaces'
import { toChannels } from './surface-parents'

export const createChannelSurfaces = (CHANNELS_ROOT: string): Surface[] => [
  {
    contextualList: true,
    depth: 0,
    pattern: /^\/channels$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'root',
  },
  {
    // Compose is a Flow over the Channels root, not a conversation: it keeps
    // its own identity so switching from a conversation to it swaps in place,
    // while opening it from the root pushes. Listed before the conversation
    // row, which would otherwise swallow `/channels/new` as a channel id.
    depth: 1,
    identityOf: () => 'compose',
    keyScope: () => 'compose',
    parentOf: toChannels,
    pattern: /^\/channels\/new$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'flow',
  },
  ...createChannelsInboxSurfaces(CHANNELS_ROOT),
  {
    // The bell opens a person's own alerts even without Admin. On a cold
    // link, return to Channels. Otherwise return to the page with the bell.
    depth: 1,
    fillsViewport: true,
    parent: 'origin',
    parentOf: toChannels,
    pattern: /^\/alerts$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },
  {
    // Thread Details retain their exact conversation through tabs, reload and cold Back.
    depth: 4,
    identityOf: (match) => `channel:${match[1]}:thread:${match[2]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({ label: 'Back to People',
      pathname: `/channels/${match[1]}/threads/${match[2]}/info/members` }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)\/info\/members\/add$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 3,
    identityOf: (match) => `channel:${match[1]}:thread:${match[2]}`,
    intent: { state: ['section', 'tab'] },
    keyScope: () => 'channel',
    parentOf: (match) => ({ label: 'Back to conversation',
      pathname: `/channels/${match[1]}/threads/${match[2]}` }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)\/info(?:\/members)?$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // Adding people is a screen over Details › People, and Back returns there.
    depth: 3,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to People',
      pathname: `/channels/${match[1]}/info/members`,
    }),
    pattern: /^\/channels\/([^/]+)\/info\/members\/add$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // A conversation's Details. `/info` holds its sections under `?section=`
    // and `/info/members` is its People section, so the two are one screen at
    // one depth: switching between them replaces the entry and never slides,
    // and Back from either leaves Details for the conversation. On `split`
    // the conversation's page draws Details itself, as a sheet over it.
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    intent: { state: ['section', 'tab'] },
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/info(?:\/members)?$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({ label: 'Back to conversation', pathname: `/channels/${match[1]}` }),
    pattern: /^\/channels\/([^/]+)\/search$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 3,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}/threads/${match[2]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)\/tools\/([^/]+)$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // An agent tool is a full phone screen over its conversation, exactly as a
    // reply thread is, and closes back to the same place.
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/tools\/([^/]+)$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // A reply thread is a full phone screen over its conversation, so the
    // retained conversation slides back into view when it closes.
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    // A research brief opened from the reply thread (or its conversation) shows over it.
    intent: { state: ['research', 'message'] },
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)\/replies\/([^/]+)$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // One conversation with the room's agent — a second thread in the same
    // channel (docs/plans/2026-09-08-agent-conversations.md). It is a pushed
    // detail under the room on `single`, so Back returns to the room's General
    // thread rather than to the Channels root; on `split` the page swaps the
    // feed in place, which is what `splitInline` says.
    depth: 2,
    fillsViewport: true,
    identityOf: (match) => `channel:${match[1]}`,
    // A research brief opened from this conversation shows over it.
    intent: { consume: ['messageId'], state: ['tab', 'files-view', 'research', 'message'] },
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // Messages, Files, Automations and Agents share a conversation URL.
    // The tab query preserves the choice through a handoff or Back.
    // It fills the viewport: a fixed header and bottom-anchored composer with a
    // scrolling feed between them, so on `single` its page shell must be a
    // non-scrolling flex column rather than the block scroller (see
    // `fillsViewport`).
    depth: 1,
    fillsViewport: true,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    intent: {
      consume: ['messageId', 'incomingCall', 'acceptCall'],
      state: ['tab', 'research', 'message'],
    },
    parentOf: toChannels,
    pattern: /^\/channels\/(?!(?:inbox|threads)(?:\/|$))([^/]+)(?:\/(?!files$|search$|threads\/[^/]+\/tools\/).*)?$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },
  {
    // The Threads inbox and the unread list are Channels-section lists, one
    // step in from the root — not tab roots of their own. The inbox shows a
    // research brief over itself (its cards and composers open one there).
    depth: 1,
    fillsViewport: true,
    intent: { state: ['research', 'cursor', 'page', 'scope', 'trail', 'limit'] },
    parentOf: toChannels,
    pattern: /^\/(?:channels\/)?threads$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },
  {
    depth: 1,
    parentOf: toChannels,
    pattern: /^\/unread-messages$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },
]

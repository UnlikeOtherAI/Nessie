import type { Surface, SurfaceParent } from './page-types'
import { toChannels, toChannelsInbox } from './surface-parents'

// Connected-mail routes live under the Comms stack, but form their own nested
// route family: account, message thread, and compose flow share the same Back
// destinations. Keeping that family together makes its stack rules explicit
// without turning the main registry into a second navigation mechanism.
export const createConnectedMailSurfaces = (commsRoot: string): Surface[] => {
  const toMail = (): SurfaceParent => ({ label: 'Back to Mailboxes', pathname: '/mail' })

  return [
    {
      fillsViewport: true,
      depth: 1,
      parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
      pattern: /^\/mail$/,
      root: commsRoot,
      section: 'comms',
      type: 'detail',
    },
    {
      fillsViewport: true,
      depth: 3,
      identityOf: (match) => `mail-compose:${match[1]}:${match[2]}`,
      parent: 'origin',
      intent: { state: ['draftId', 'reply', 'threadId'] },
      keyScope: () => 'mail-compose',
      parentOf: (match) => ({ label: 'Back to mail', pathname: `/mail/${match[1]}/${match[2]}` }),
      pattern: /^\/mail\/([^/]+)\/([^/]+)\/compose$/,
      root: commsRoot,
      section: 'comms',
      type: 'flow',
    },
    {
      fillsViewport: true,
      depth: 3,
      identityOf: (match) => `mail:${match[1]}:${match[2]}:${match[3]}`,
      keyScope: () => 'mail-thread',
      parentOf: (match) => ({ label: 'Back to mail', pathname: `/mail/${match[1]}/${match[2]}` }),
      pattern: /^\/mail\/([^/]+)\/([^/]+)\/threads\/([^/]+)$/,
      root: commsRoot,
      section: 'comms',
      splitInline: true,
      type: 'nested',
    },
    {
      fillsViewport: true,
      depth: 2,
      identityOf: (match) => `mail:${match[1]}:${match[2]}`,
      intent: { state: ['filter'] },
      keyScope: () => 'mail-account',
      parentOf: toMail,
      pattern: /^\/mail\/([^/]+)\/([^/]+)$/,
      root: commsRoot,
      section: 'comms',
      type: 'detail',
    },
  ]
}

// Canonical Wave 3 Channels › INBOX surfaces live in the Channels stack.
export const createChannelsInboxSurfaces = (channelsRoot: string): Surface[] => [
  {
    depth: 3,
    fillsViewport: true,
    identityOf: (match) => `channels-inbox-mail-compose:${match[1]}:${match[2]}`,
    intent: { state: ['draftId', 'reply', 'replyAll', 'forward', 'threadId', 'folder'] },
    keyScope: () => 'mail-compose',
    parent: 'origin',
    parentOf: (match) => ({
      label: 'Back to mail',
      pathname: `/channels/inbox/mail/${match[1]}/${match[2]}`,
    }),
    pattern: /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)\/compose$/,
    root: channelsRoot,
    section: 'channels',
    type: 'flow',
  },
  {
    depth: 3,
    fillsViewport: true,
    identityOf: (match) => `channels-inbox-mail:${match[1]}:${match[2]}:${match[3]}`,
    intent: { state: ['filter', 'folder'] },
    keyScope: () => 'mail-thread',
    parentOf: (match) => ({
      label: 'Back to mail',
      pathname: `/channels/inbox/mail/${match[1]}/${match[2]}`,
    }),
    pattern: /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)\/threads\/([^/]+)$/,
    root: channelsRoot,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 2,
    fillsViewport: true,
    identityOf: (match) => `channels-inbox-mail:${match[1]}:${match[2]}`,
    intent: { state: ['filter', 'folder'] },
    keyScope: () => 'mail-account',
    parentOf: toChannelsInbox,
    pattern: /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)$/,
    root: channelsRoot,
    section: 'channels',
    type: 'detail',
  },
  {
    depth: 2,
    fillsViewport: true,
    identityOf: () => 'channels-inbox:all',
    intent: { state: ['filter'] },
    keyScope: () => 'mail-all',
    parentOf: toChannelsInbox,
    pattern: /^\/channels\/inbox\/all$/,
    root: channelsRoot,
    section: 'channels',
    type: 'detail',
  },
  {
    depth: 2,
    fillsViewport: true,
    intent: { state: ['research', 'cursor', 'page', 'scope', 'trail', 'limit'] },
    parentOf: toChannelsInbox,
    pattern: /^\/channels\/inbox\/threads$/,
    root: channelsRoot,
    section: 'channels',
    type: 'detail',
  },
  {
    depth: 2,
    fillsViewport: true,
    intent: { state: ['section'] },
    parentOf: toChannelsInbox,
    pattern: /^\/channels\/inbox\/unread$/,
    root: channelsRoot,
    section: 'channels',
    type: 'detail',
  },
  {
    depth: 1,
    fillsViewport: true,
    parentOf: toChannels,
    pattern: /^\/channels\/inbox$/,
    root: channelsRoot,
    section: 'channels',
    type: 'detail',
  },
]

export type ConversationRouteStep = 'add-members' | 'conversation' | 'info' | 'members'

export type ConversationRoute = {
  channelId: string
  threadId?: string
  step: ConversationRouteStep
}

const channelRoutePattern = /^\/channels\/([^/?#]+)(?:\/(.*))?$/

// Conversation destinations remain URL-addressable because the same routes are
// opened from the desktop sidebar, mobile tabs, notifications, and the WebView.
// This also gives every nested mobile screen a deterministic Back destination
// when a notification opened it without browser history.
//
// `info` and `members` are one screen — a conversation's Details, at its
// General (or another `?section=`) and its People section — so both return
// to the conversation; adding people is the one screen deeper, over People.
export const getConversationRoute = (pathname: string): ConversationRoute | null => {
  const match = pathname.match(channelRoutePattern)
  if (!match) return null

  const [, channelId, remainder = ''] = match
  if (!channelId) return null

  const thread = /^threads\/([^/]+)(?:\/(.*))?$/.exec(remainder)
  const detail = thread?.[2] ?? remainder
  const origin = { channelId, ...(thread ? { threadId: thread[1] } : {}) }
  if (detail === 'info') return { ...origin, step: 'info' }
  if (detail === 'info/members') return { ...origin, step: 'members' }
  if (detail === 'info/members/add') return { ...origin, step: 'add-members' }

  // Reply-thread routes still sit over a conversation, so the phone Back
  // affordance returns to the Channels root rather than opening Details.
  return { ...origin, step: 'conversation' }
}

/** True on any of the three Details routes. */
export const isConversationDetailsRoute = (route: ConversationRoute | null): boolean =>
  route !== null && route.step !== 'conversation'

const conversationPath = (channelId: string, threadId?: string): string =>
  `/channels/${channelId}${threadId ? `/threads/${threadId}` : ''}`

export const conversationFilesPath = (channelId: string, threadId?: string, search = ''): string => {
  const next = new URLSearchParams({ tab: 'files' })
  for (const [key, value] of new URLSearchParams(search)) {
    if (key.startsWith('files-')) next.append(key, value)
  }
  return `${conversationPath(channelId, threadId)}?${next}`
}

export const conversationFileMessagePath = (
  channelId: string,
  file: { threadId: string; messageId: string; source?: { rootMessageId: string | null } },
): string => {
  const thread = conversationPath(channelId, file.threadId)
  const root = file.source?.rootMessageId
  return `${thread}${root ? `/replies/${root}` : ''}?message=${file.messageId}`
}

export const conversationParentPath = (route: ConversationRoute): string => {
  const channelPath = conversationPath(route.channelId, route.threadId)

  switch (route.step) {
    case 'add-members':
      return `${channelPath}/info/members`
    case 'members':
    case 'info':
      return channelPath
    case 'conversation':
      return '/channels'
  }
}

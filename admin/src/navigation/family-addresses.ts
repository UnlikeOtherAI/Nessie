import {
  FAMILY_CHAT_ROOT, FAMILY_PARENTS_PEOPLE, FAMILY_PARENTS_PLAN, familyChildChatPath, familyChildPath,
  familyConversationPath,
} from './family-paths'

/**
 * The family screen a work address opens (docs/navigation/overview.md →
 * "Family shell"). Alerts, push notifications, links in messages and the
 * consent return still name work addresses, because they are written for
 * every team; the section gate, which already sends every address a family
 * cannot open to Home, asks this first and sends a known one to the family's
 * own screen instead. Pure, so every mapping is tested without a browser.
 *
 * A mapped address that the person still may not open (a child handed a
 * parent's screen) is caught by the same gate on the next pass and lands on
 * Home. Null means no family screen answers the address.
 */

type Address = { pathname: string; search?: string; hash?: string }

const segment = (value: string): string | null => {
  try { return decodeURIComponent(value) } catch { return null }
}

export const familyAddressOf = ({ pathname, search = '' }: Address): string | null => {
  const query = new URLSearchParams(search)
  const path = pathname.replace(/\/+$/, '') || '/'

  // A supervisor's alert: a child's conversation in the parents' reader.
  const reader = /^\/admin\/people\/([^/]+)\/conversations$/.exec(path)
  if (reader) {
    const userId = segment(reader[1]!)
    if (!userId) return null
    const threadId = query.get('conversation')
    return threadId ? familyChildChatPath(userId, threadId) : familyChildPath(userId)
  }
  if (/^\/admin\/people(?:\/[^/]+)?$/.test(path)) return FAMILY_PARENTS_PEOPLE
  // A payment that needs a parent: the family's plan.
  if (path === '/admin/billing') return FAMILY_PARENTS_PLAN

  // A person's own accounts (a connection alert, the consent return) and profile: Me.
  if (/^\/settings\/(?:accounts|profile)(?:\/.*)?$/.test(path)) return '/family/me'

  // A conversation, a reply thread in it, or the list: Chat. A message to open at keeps its query.
  const thread = /^\/channels\/([^/]+)\/threads\/([^/]+)\/replies\/([^/]+)$/.exec(path)
  if (thread) {
    const [channelId, threadId, rootId] = [thread[1]!, thread[2]!, thread[3]!].map(segment)
    if (!channelId || !threadId || !rootId) return null
    return `${familyConversationPath(channelId)}/threads/${encodeURIComponent(threadId)}`
      + `/replies/${encodeURIComponent(rootId)}${search}`
  }
  const channel = /^\/channels\/([^/]+)$/.exec(path)
  if (channel && channel[1] !== 'new' && channel[1] !== 'threads') {
    const channelId = segment(channel[1]!)
    return channelId ? `${familyConversationPath(channelId)}${search}` : null
  }
  if (path === '/channels') return FAMILY_CHAT_ROOT

  // A board's ticket or a document of the family's own project: Lists and Notes.
  const docs = /^\/projects\/[^/]+\/docs$/.exec(path)
  if (docs) {
    const pageId = query.get('pageId')
    return pageId ? `/family/notes/${encodeURIComponent(pageId)}` : '/family/notes'
  }
  if (/^\/projects\/[^/]+\/board(?:\/.*)?$/.test(path)) return '/family/lists'
  if (/^\/knowledge-base(?:\/.*)?$/.test(path)) return '/family/notes'

  // An agent's page: the family's helpers.
  if (/^\/agents(?:\/.*)?$/.test(path)) return '/family/helpers'
  return null
}

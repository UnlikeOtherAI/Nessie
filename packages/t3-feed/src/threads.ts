import {
  guessThreadLinkRef, hostedThreadLink, notificationChildThreadId, parseThreadLinkHref, threadActionReference,
  threadLinkCandidates, threadReadTarget, type Item,
} from '../upstream/t3.js'

/** A structured reference travels through the same native link handler as Markdown. */
export const threadHref = (id?: string, environment?: string): string | undefined => {
  if (!id || typeof id !== 'string') return undefined
  return environment ? hostedThreadLink({ environmentId: environment, threadId: id })
    : `t3-thread://v1/${id}`
}

/** Notification rows open the child directly. Reading or acting on a thread has a separate arrow beside the output. */
export const workThread = (item: Item, environmentId = '') => {
  const source = item['source']
  if (item.type === 'notification' && source && typeof source === 'object') {
    const thread = threadHref(notificationChildThreadId(source), environmentId)
    if (thread) return { thread, notification: true }
  }
  if (item.type !== 'dynamic_tool' || typeof item['toolName'] !== 'string') return undefined
  const read = threadReadTarget(item, environmentId)
  const target = read?.ref ?? threadActionReference(item, environmentId)
  if (!target) return undefined
  return { thread: threadHref(target.threadId, target.environmentId), title: read?.title, notification: false }
}

/** The only machines eligible for a link are the ones in the selected team's session list. */
export type ThreadMachine = {
  readonly executorId: string; readonly enabled: boolean; readonly serviceOnly?: boolean
  readonly snapshot?: { readonly environmentId: string; readonly rows: readonly { readonly id: string }[] } | null
}
export type ThreadOrigin = { readonly executorId: string; readonly environmentId: string; readonly threadId: string }

const valid = (part: string) => Boolean(part && part !== '.' && part !== '..'
  && !Array.from(part).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))

/** Index the advertised sessions once for all the links in a message. Environment and computer are independent. */
export function threadLookup(machines: readonly ThreadMachine[] | undefined, origin?: ThreadOrigin) {
  const index = new Map<string, ThreadOrigin[]>()
  for (const { executorId, enabled, serviceOnly, snapshot } of machines ?? []) {
    if (!enabled || serviceOnly || !snapshot?.environmentId || !valid(executorId)) continue
    for (const { id } of snapshot.rows) {
      if (!valid(id)) continue
      const list = index.get(id) ?? []
      list.push({ executorId, environmentId: snapshot.environmentId, threadId: id })
      index.set(id, list)
    }
  }

  return (href: string): ThreadOrigin | null => {
    const link = parseThreadLinkHref(href)
    if (!link || !valid(link.threadId) || (link.environmentId !== null && !valid(link.environmentId))) return null
    if (origin && link.environmentId === origin.environmentId && link.hosted) {
      return { ...origin, threadId: link.threadId }
    }
    const candidates = threadLinkCandidates(link, origin?.environmentId ?? '')
    // Custom links can name both an escaped ID and a decoded one. Read the list before choosing between them.
    if (!machines && candidates.length > 1) return null
    const find = ({ environmentId, threadId }: { environmentId: string; threadId: string }) =>
      index.get(threadId)?.filter(row => row.environmentId === environmentId) ?? []
    for (const candidate of candidates) {
      const matches = find(candidate)
      const own = matches.find(row => row.executorId === origin?.executorId)
      if (own) return own
      if (matches.length > 1) return null
      if (matches[0]) return matches[0]
    }
    if (link.environmentId === null) {
      // An unscoped v1 link needs a unique match. Ambiguity must not become an invented local destination.
      const guessed = guessThreadLinkRef(link, candidates.flatMap(({ threadId }) => index.get(threadId) ?? []))
      return guessed ? find(guessed)[0] ?? null : null
    }
    // An explicitly local child may precede the next snapshot. Only its own computer can answer for it.
    return origin && link.environmentId === origin.environmentId ? { ...origin, threadId: link.threadId } : null
  }
}

/** A link never supplies a Nessie computer id. Resolve T3 environments against the caller's list, then let the
 * normal session read check access again. A v1 link prefers its own machine and can name a unique match elsewhere. */
export function threadDestination(href: string, machines: readonly ThreadMachine[] | undefined, origin?: ThreadOrigin) {
  return threadLookup(machines, origin)(href)
}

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

/** A link never supplies a Nessie computer id. Resolve T3 environments against the caller's list, then let the
 * normal session read check access again. A v1 link prefers its own machine and can name a unique match elsewhere. */
export function threadDestination(href: string, machines: readonly ThreadMachine[], origin?: ThreadOrigin) {
  const link = parseThreadLinkHref(href)
  if (!link || !valid(link.threadId) || (link.environmentId !== null && !valid(link.environmentId))) return null
  const listed = machines.flatMap(({ executorId, enabled, serviceOnly, snapshot }) => {
    if (!enabled || serviceOnly || !snapshot?.environmentId || !valid(executorId)) return []
    return snapshot.rows.filter(({ id }) => valid(id))
      .map(({ id }) => ({ executorId, environmentId: snapshot.environmentId, threadId: id }))
  })
  if (origin && link.environmentId === origin.environmentId && link.hosted) {
    return { ...origin, threadId: link.threadId }
  }
  const candidates = threadLinkCandidates(link, origin?.environmentId ?? '')
  const find = ({ environmentId, threadId }: { environmentId: string; threadId: string }) =>
    listed.filter(row => row.environmentId === environmentId && row.threadId === threadId)
  for (const candidate of candidates) {
    const matches = find(candidate)
    const own = matches.find(row => row.executorId === origin?.executorId)
    if (own) return own
    if (matches.length) return matches.length === 1 ? matches[0] : null
  }
  const guessed = guessThreadLinkRef(link, listed)
  if (guessed) return find(guessed)[0] ?? null
  // A local child may precede the next snapshot. Only this machine can answer for it.
  if (origin && (link.environmentId === null || link.environmentId === origin.environmentId)) {
    return { ...origin, threadId: link.threadId }
  }
  return null
}

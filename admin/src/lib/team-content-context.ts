/** One tab's admitted content boundary. This is a presentation fence, never server authority. */
export type TeamContentIdentity = {
  apiOrigin: string
  userId: string
  organizationId: string
  teamId: string
}
export type TeamContentContext = Readonly<{
  key: string | null
  generation: string
  signal: AbortSignal
}>

const listeners = new Set<() => void>()
const documentId = crypto.randomUUID()
let sequence = 0
let controller = new AbortController()
let current: TeamContentContext = Object.freeze({ key: null, generation: `${documentId}:0`, signal: controller.signal })

export const teamContentKey = (identity: TeamContentIdentity): string => JSON.stringify([
  identity.apiOrigin.replace(/\/$/, ''), identity.userId, identity.organizationId, identity.teamId,
])
export const readTeamContentContext = (): TeamContentContext => current
export const isCurrentTeamContent = (context: TeamContentContext): boolean =>
  context === current && !context.signal.aborted
export const subscribeTeamContent = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const replaceContext = (key: string | null): void => {
  controller.abort()
  controller = new AbortController()
  current = Object.freeze({ key, generation: `${documentId}:${++sequence}`, signal: controller.signal })
  if (typeof window !== 'undefined') {
    const target = window as Window & {
      __nessieContentGeneration?: string; __nessieDesktopRetireContent?: () => void
    }
    target.__nessieContentGeneration = current.generation
    target.__nessieDesktopRetireContent?.()
  }
  for (const listener of listeners) listener()
}
export const activateTeamContent = (identity: TeamContentIdentity): void => {
  const key = teamContentKey(identity)
  if (key !== current.key) replaceContext(key)
}
/** Fence synchronously, before awaiting query cancellation or publishing the replacement session. */
export const retireTeamContent = (): void => { if (current.key !== null) replaceContext(null) }

export const scopedContentStorageKey = (
  key: string,
  context: TeamContentContext = current,
): string | null => context.key ? `nessie.content.v1:${encodeURIComponent(context.key)}:${key}` : null

export const assertCurrentTeamContent = (context: TeamContentContext): void => {
  if (!isCurrentTeamContent(context)) throw new DOMException('The content context changed', 'AbortError')
}

/** Refuse late successes AND late errors before mutation callbacks or shared caches see them. */
export const runInTeamContent = async <T>(
  context: TeamContentContext,
  operation: () => Promise<T>,
): Promise<T> => {
  assertCurrentTeamContent(context)
  try {
    const value = await operation()
    assertCurrentTeamContent(context)
    return value
  } catch (error) {
    assertCurrentTeamContent(context)
    throw error
  }
}

/** Private reads require admission even when a disabled query is manually retried. */
export const runInAdmittedTeamContent = <T>(
  context: TeamContentContext,
  operation: () => Promise<T>,
): Promise<T> => context.key === null
  ? Promise.reject(new DOMException('No team content is admitted.', 'AbortError'))
  : runInTeamContent(context, operation)

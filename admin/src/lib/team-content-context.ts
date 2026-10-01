/** One tab's admitted content boundary. This is a presentation fence, never server authority. */
export type TeamContentIdentity = {
  apiOrigin: string
  userId: string
  organizationId: string
  teamId: string
  sessionId: string
  scopeGeneration: string
}
export type TeamContentContext = Readonly<{
  key: string | null
  sessionKey: string | null
  generation: string
  signal: AbortSignal
}>

const listeners = new Set<() => void>()
const documentId = crypto.randomUUID()
let sequence = 0
let controller = new AbortController()
let sessionFence: string | null = null
let current: TeamContentContext = Object.freeze({
  key: null, sessionKey: null, generation: `${documentId}:0`, signal: controller.signal,
})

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
const replaceContext = (key: string | null, fence: string | null = null): void => {
  controller.abort()
  controller = new AbortController()
  sessionFence = fence
  current = Object.freeze({ key, sessionKey: fence,
    generation: `${documentId}:${++sequence}`, signal: controller.signal })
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
  const fence = JSON.stringify([identity.sessionId, identity.scopeGeneration])
  if (key !== current.key || fence !== sessionFence) replaceContext(key, fence)
}
/** Fence synchronously, before awaiting query cancellation or publishing the replacement session. */
export const retireTeamContent = (): void => { if (current.key !== null) replaceContext(null) }

export const scopedContentStorageKey = (
  key: string,
  context: TeamContentContext = current,
): string | null => context.key ? `nessie.content.v1:${encodeURIComponent(context.key)}:${key}` : null

/** A read cache belongs to the original live session; drafts retain their durable team key. */
export const scopedReadContentStorageKey = (key: string, context: TeamContentContext = current): string | null => {
  const scoped = scopedContentStorageKey(key, context)
  return scoped && context.sessionKey ? `${scoped}:session:${encodeURIComponent(context.sessionKey)}` : null
}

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

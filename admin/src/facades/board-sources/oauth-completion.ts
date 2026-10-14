export type BoardSourceSignIn = { authorizeUrl: string; callbackOrigin: string; state: string }
export type BoardSourceAttempt = { popup: Window; callbackOrigin: string; state: string; provider: string }

export const postBoardSourceTrelloResult = (attempt: BoardSourceAttempt, ok: boolean): void => {
  try {
    attempt.popup.postMessage({ source: 'nessie-board-source', phase: 'trello-result', state: attempt.state, ok },
      attempt.callbackOrigin)
  } catch { /* Closing or navigating the popup does not undo the authorized connection. */ }
}

/** A popup completion is only a correlated request to re-read authorized accounts. */
export const readBoardSourceCompletion = (
  event: Pick<MessageEvent, 'data' | 'origin' | 'source'>,
  attempt: BoardSourceAttempt | null,
): { kind: 'completed'; ok: boolean } | { kind: 'trello-token'; token: string } | null => {
  if (!attempt || !attempt.state || event.source !== attempt.popup
    || event.origin !== attempt.callbackOrigin) return null
  const data: unknown = event.data
  if (!data || typeof data !== 'object') return null
  const value = data as Record<string, unknown>
  if (value.source !== 'nessie-board-source' || value.state !== attempt.state) return null
  if (value.phase === 'trello-token') {
    if (attempt.provider !== 'trello' || typeof value.token !== 'string' || !value.token
      || value.token.length > 4096 || Object.keys(value)
        .some((key) => !['source', 'phase', 'state', 'token'].includes(key))) return null
    return { kind: 'trello-token', token: value.token }
  }
  if (Object.keys(value).some((key) => !['source', 'ok', 'state'].includes(key))
    || value.source !== 'nessie-board-source' || typeof value.ok !== 'boolean'
    || value.state !== attempt.state) return null
  return { kind: 'completed', ok: value.ok }
}

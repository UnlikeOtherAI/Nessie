/** The preview understands chat paths. The existing screen handles arrival intents and composing a new message. */
export function canPresentNativeChatLocation(path: string, location: {
  pathname: string; search: string; hash: string; state?: unknown
}, navigationType: string, previousWebPath: string | null): boolean {
  if (path === '/channels/new' || location.search || location.hash) return false
  // The web screen may consume a query intent with a replace while its asynchronous jump is still in flight.
  if (navigationType === 'REPLACE' && previousWebPath === location.pathname) return false
  if (typeof location.state !== 'object' || location.state === null) return true
  const state = location.state as Record<string, unknown>
  return state.interfaceChatPresenter !== 'web' && state.focusComposer !== true
    && typeof state.highlightMessageId !== 'string' && typeof state.highlightCallId !== 'string'
}

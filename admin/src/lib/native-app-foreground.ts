/** Event emitted by the React Native shell when its host app becomes active. */
export const NATIVE_APP_FOREGROUND_EVENT = 'nessie:native-app-foreground'

/**
 * WKWebView does not reliably emit a visible document event while backgrounded,
 * so native callers carry an explicit boolean instead.
 */
export const isNativeAppForegroundEvent = (event: Event): boolean =>
  event.type === NATIVE_APP_FOREGROUND_EVENT
  && (event as Event & { detail?: unknown }).detail === true

/** One return signal for external consent on browsers and persistent native WebViews. */
export const subscribeToAppForeground = (
  refresh: () => void,
  targets: { window: EventTarget; document: EventTarget & { visibilityState: string } } = { window, document },
): (() => void) => {
  const onReturn = () => { if (targets.document.visibilityState !== 'hidden') refresh() }
  const onNativeReturn = (event: Event) => { if (isNativeAppForegroundEvent(event)) refresh() }
  targets.window.addEventListener('nessie:connection-oauth-complete', refresh)
  targets.window.addEventListener('focus', onReturn)
  targets.document.addEventListener('visibilitychange', onReturn)
  targets.window.addEventListener(NATIVE_APP_FOREGROUND_EVENT, onNativeReturn)
  return () => {
    targets.window.removeEventListener('nessie:connection-oauth-complete', refresh)
    targets.window.removeEventListener('focus', onReturn)
    targets.document.removeEventListener('visibilitychange', onReturn)
    targets.window.removeEventListener(NATIVE_APP_FOREGROUND_EVENT, onNativeReturn)
  }
}

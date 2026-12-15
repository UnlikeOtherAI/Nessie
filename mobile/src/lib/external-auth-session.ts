import { reportMobileFault } from './error-reporting'
import * as WebBrowser from 'expo-web-browser'

import {
  externalAuthErrorResult,
  mapExternalAuthSessionResult,
  type ExternalAuthTerminalResult,
} from './external-auth-delivery'

// `callbackUrl` is the return the page asked the provider for
// (`externalAuthSessionCallbackUrl`): ASWebAuthenticationSession captures its
// scheme, and Custom Tabs hands it to whichever app owns the scheme.
export const completeExternalAuth = async (
  authorizeUrl: string,
  callbackUrl: string,
  state?: string,
  requireCallbackState = false,
): Promise<ExternalAuthTerminalResult> => {
  try {
    const terminal = mapExternalAuthSessionResult(
      await WebBrowser.openAuthSessionAsync(authorizeUrl, callbackUrl),
      callbackUrl,
      state,
      requireCallbackState,
    )
    if (terminal.kind === 'error') reportMobileFault('auth_session_failed')
    return terminal
  } catch (error) {
    reportMobileFault('auth_session_failed', error)
    return externalAuthErrorResult(callbackUrl, state)
  }
}

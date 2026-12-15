import { reportMobileFault } from './error-reporting'
import * as WebBrowser from 'expo-web-browser'
import {
  externalAuthErrorResult,
  mapExternalAuthSessionResult,
  type ExternalAuthTerminalResult,
} from './external-auth-delivery'

const AUTH_CALLBACK_URL = 'nessie://auth/callback'
export const completeExternalAuth = async (
  authorizeUrl: string,
  state?: string,
): Promise<ExternalAuthTerminalResult> => {
  try {
    const terminal = mapExternalAuthSessionResult(
      await WebBrowser.openAuthSessionAsync(authorizeUrl, AUTH_CALLBACK_URL),
      state,
    )
    if (terminal.kind === 'error') reportMobileFault('auth_session_failed')
    return terminal
  } catch (error) {
    reportMobileFault('auth_session_failed', error)
    return externalAuthErrorResult(state)
  }
}

import type { NativeShellMessage } from './native-shell-message'

export type ConnectorAuthorizationMessage = NativeShellMessage & {
  authorizationUrl: string
  requestId?: string
  type: 'nessie:connector-authorization'
}

type OpenUrl = (url: string) => Promise<unknown>

export type ConnectorAuthorizationOpenResult = 'opened' | 'failed'

export const connectorAuthorizationResultScript = (
  requestId: string,
  outcome: ConnectorAuthorizationOpenResult,
): string => `
try {
  window.dispatchEvent(new CustomEvent('nessie:native-connector-authorization-result', {
    detail: ${JSON.stringify({ requestId, outcome })},
  }));
} catch (e) {}
true;
`

/** A connector authorization target may be dynamic, but it must be a safe HTTPS URL. */
export const isConnectorAuthorizationUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:'
      && parsed.hostname.length > 0
      && !parsed.username
      && !parsed.password
  } catch {
    return false
  }
}

/** This is a distinct bridge capability, never the generic call-link message. */
export const isConnectorAuthorizationMessage = (
  message: NativeShellMessage,
): message is ConnectorAuthorizationMessage =>
  message.type === 'nessie:connector-authorization'
  && typeof message.authorizationUrl === 'string'
  && (message.requestId === undefined || typeof message.requestId === 'string')

/** Open a validated authorization URL in the operating system browser. */
export const openConnectorAuthorizationUrl = async (
  url: string,
  openUrl: OpenUrl,
): Promise<ConnectorAuthorizationOpenResult> => {
  if (!isConnectorAuthorizationUrl(url)) {
    console.warn('[mobile] blocked invalid connector authorization URL')
    return 'failed'
  }
  try {
    await openUrl(url)
    return 'opened'
  } catch {
    console.warn('[mobile] could not open connector authorization URL')
    return 'failed'
  }
}

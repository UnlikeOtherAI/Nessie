type OpenUrl = (url: string) => Promise<unknown>

type ConnectorAuthorizationOpenResult = 'opened' | 'failed'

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

/** Native credentials are sent only to the API origin selected by the app build. */
export const nativeApiOrigin = (value: string): string | null => {
  try {
    if (!/^https?:\/\/[^/?#\\\s]+\/?$/u.test(value)) return null
    const url = new URL(value)
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    return url.origin
  } catch { return null }
}

export const bindNativeVoiceApi = <T extends { apiBaseUrl: string }>(provisioning: T, configured: string): T => {
  const origin = nativeApiOrigin(configured)
  if (!origin || nativeApiOrigin(provisioning.apiBaseUrl) !== origin) {
    throw new Error('Native voice API origin does not match this build.')
  }
  return { ...provisioning, apiBaseUrl: origin }
}

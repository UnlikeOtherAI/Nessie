import { getBaseUrl } from './api-client'

/**
 * Capture before terminal retirement. This can only remove a named device;
 * it cannot refresh, recover admission, read content or adopt another account.
 */
export const captureNativePushCleanup = (bearer: string | null) => {
  const baseUrl = getBaseUrl()
  return async (deviceToken: string): Promise<void> => {
    if (!bearer) throw new Error('Native push cleanup requires the ending session')
    const response = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(deviceToken)}`, {
      method: 'DELETE',
      credentials: 'omit',
      headers: { authorization: `Bearer ${bearer}` },
    })
    if (!response.ok) throw new Error(`Native push cleanup failed (${response.status})`)
  }
}

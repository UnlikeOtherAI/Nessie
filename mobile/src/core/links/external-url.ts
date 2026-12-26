const MAX_EXTERNAL_URL_CHARS = 4096

/**
 * Validates that a URL is safe to hand off to the OS browser.
 * Only `https:` and `http:` URLs without backslashes, control characters,
 * or embedded credentials are accepted.
 */
export const parseSafeExternalUrl = (value: string): string | null => {
  if (value.length === 0 || value.length > MAX_EXTERNAL_URL_CHARS || /[\\\u0000-\u001f\u007f]/.test(value)) {
    return null
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    return null
  }
  return url.href
}

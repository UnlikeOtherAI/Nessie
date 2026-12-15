const PATH_BASE = 'https://internal.invalid'

export const internalAdminPath = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')
    || /[\\\u0000-\u001f\u007f]/.test(value)) return null
  const url = new URL(value, PATH_BASE)
  return url.origin === PATH_BASE && !url.pathname.startsWith('//') ? value : null
}

export const isAdminDocumentUrl = (value: string, adminUrl: string): boolean => {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && url.origin === new URL(adminUrl).origin
  } catch {
    return false
  }
}

export const isAdminBridgeSender = (value: string, adminUrl: string, android: boolean): boolean => {
  if (!isAdminDocumentUrl(value, adminUrl)) return false
  // Android's legacy interface reports the top-level URL even for child frames.
  // WebMessageListener supplies the caller's bare origin.
  return !android || value === new URL(value).origin
}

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

/** Bearer-bearing file helpers accept only API paths on their configured origin. */
export const resolveAuthedApiPath = (path: string, apiBase: string, adminOrigin: string): string | null => {
  if (!path.startsWith('/api/') || /[\\\u0000-\u0020\u007f]/.test(path)) return null
  try {
    const base = new URL(apiBase || adminOrigin)
    const target = new URL(`${apiBase}${path}`, adminOrigin)
    if (!['http:', 'https:'].includes(target.protocol) || target.origin !== base.origin
      || target.username || target.password || target.hash || !target.pathname.startsWith('/api/')) return null
    return `${apiBase}${path}`
  } catch { return null }
}

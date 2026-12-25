const WORK_HOST = 'app.nessie.works'
const FAMILY_HOST = 'family.nessie.works'
const TENANT_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.nessie\.works$/
const TEAM_SLUG = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
const RESERVED = new Set(['api', 'app', 'assets', 'docs', 'downloads', 'family', 'mailout', 'www'])
const WORK_SECTIONS = new Set([
  'admin', 'alerts', 'browser-window', 'calendar', 'channels', 'comms', 'dev', 'documents', 'feedback', 'finance',
  'knowledge-base', 'mail', 'news', 'projects', 'search', 'settings', 'threads', 'unread-messages',
])
const isWorkPath = (path: string): boolean => WORK_SECTIONS.has(path.split('/')[1] ?? '')
const FAMILY_SECTION = /^\/family(?:\/|$)/

export type NativeHostedLink =
  | { path: string }
  | { path: string; host: string; team: string }

/** Keep the WebView on its own origin. Tenant routes still require authenticated admission. */
export const parseNativeHostedLink = (value: string, app: 'nessie' | 'family'): NativeHostedLink | null => {
  if (value.length > 4096 || /[\\\u0000-\u001f\u007f]/.test(value)) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
  const { hostname, pathname, search, hash } = url
  if (app === 'family') {
    if (hostname !== FAMILY_HOST) return null
    const path = pathname.slice('/app'.length)
    if (pathname === '/app' || pathname === '/app/') return { path: `/family${search}${hash}` }
    return pathname.startsWith('/app/') && FAMILY_SECTION.test(path) ? { path: `${path}${search}${hash}` } : null
  }
  if (hostname === WORK_HOST) {
    return isWorkPath(pathname) ? { path: `${pathname}${search}${hash}` } : null
  }
  if (!TENANT_HOST.test(hostname) || RESERVED.has(hostname.split('.')[0] ?? '')) return null
  const team = pathname.split('/')[1] ?? ''
  const path = pathname.slice(team.length + 1)
  return TEAM_SLUG.test(team) && isWorkPath(path)
    ? { host: hostname, team, path: `${path}${search}${hash}` } : null
}

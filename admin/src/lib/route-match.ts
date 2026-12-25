/**
 * Pure route-pattern matcher with React Router's `matchPath({ path, end: true })` semantics,
 * without pulling `react-router-dom` into the mobile Hermes bundle.
 */
export const matchRoutePath = (pattern: string, pathname: string): boolean => {
  const cleanPattern = pattern.replace(/\/+$/, '') || '/'
  const cleanPath = (pathname.split(/[?#]/, 1)[0] ?? '/').replace(/\/+$/, '') || '/'
  if (cleanPattern === '/*' || cleanPattern === '*') return true
  const patParts = cleanPattern === '/' ? [] : cleanPattern.slice(1).split('/')
  const pathParts = cleanPath === '/' ? [] : cleanPath.slice(1).split('/')
  for (let i = 0; i < patParts.length; i++) {
    const seg = patParts[i]!
    if (seg === '*') return i === patParts.length - 1
    const actual = pathParts[i]
    if (actual === undefined) return false
    if (seg.startsWith(':')) {
      if (actual.length === 0) return false
      continue
    }
    if (seg.toLowerCase() !== actual.toLowerCase()) return false
  }
  return pathParts.length === patParts.length
}

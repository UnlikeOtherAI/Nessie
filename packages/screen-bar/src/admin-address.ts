type Address = { path: string; query: URLSearchParams; fragment: string }

const read = (address: string): Address => {
  const [whole = '', fragment = ''] = address.split(/#(.*)/s, 2)
  const [path = '', query = ''] = whole.split(/\?(.*)/s, 2)
  return { path, query: new URLSearchParams(query), fragment }
}

const write = ({ path, query, fragment }: Address): string =>
  (query.size ? `${path}?${query}` : path) + (fragment ? `#${fragment}` : '')

const SECURITY = ['/admin/security', '/settings/security']
const COMPUTERS = ['/admin/computers', '/admin/personal/computers', '/settings/computers']
/** A sign-in request ChatGPT or Claude sent here with the team it is for, and a code an agent printed. */
const SIGN_IN_REQUEST = ['authorize', 'approvalOrg', 'approvalTeam', 'browser', 'code']

/**
 * The address of an Admin or settings screen that a native stack, a saved session and a snapshot may hold.
 *
 * What opens something once is left out: a sign-in request, a pairing code, and every fragment. The fragments
 * these screens are opened with are a confirmation token, a telephone challenge, or the part of the page an
 * alert is about (`#machine-access`, `#local-inference-host-<id>`). The controller reads them from the whole
 * address, once. The query is written out again, so two spellings of one address come out the same.
 */
export function presentedAdminAddress(address: string): string {
  const { path, query } = read(address)
  if (SECURITY.includes(path)) for (const field of SIGN_IN_REQUEST) query.delete(field)
  if (COMPUTERS.includes(path) && query.has('create')) query.delete('code')
  return write({ path, query, fragment: '' })
}

/**
 * Where an older Admin or settings address leads, or null for one that is a screen of its own. The router
 * of the web page makes the same moves (`admin/src/router.tsx`).
 */
export function forwardedAdminAddress(address: string): string | null {
  const { path, query, fragment } = read(address)
  switch (path) {
    case '/settings/usage':
    case '/admin/personal/usage':
      return '/admin/billing'
    case '/settings/hubspot':
    case '/admin/personal/hubspot':
      return '/admin/apps'
    case '/admin/personal/security':
      return write({ path: '/admin/security', query, fragment })
    case '/settings/keys':
    case '/admin/keys':
    case '/admin/personal/keys':
      // Access keys is one list now, with no choice of whose keys to show.
      query.delete('scope')
      query.set('tab', 'keys')
      return write({ path: path.startsWith('/admin/') ? '/admin/security' : '/settings/security', query, fragment: '' })
    default:
      return null
  }
}

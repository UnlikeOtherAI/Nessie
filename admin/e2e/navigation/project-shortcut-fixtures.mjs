import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'
export { ids }
export const otherTeam = '11111111-1111-4111-8111-000000000900'
const otherProject = '11111111-1111-4111-8111-000000000901'
const sections = ['channels', 'comms', 'finance', 'projects', 'dev', 'knowledge', 'admin', 'search']

/** Synthetic account boundary shared by the browser and native WebView checks. */
export const createProjectShortcutFixtures = (initial = {}) => {
  const base = createReadCacheFixtures()
  const state = { pinned: [], order: null, writes: [], fail: false, accessible: true, identity: 'emoji', extraProjects: 0, ...initial }
  const navigationOrder = () => {
    const pinned = state.pinned.map(id => `project:${id}`)
    const order = (state.order ?? sections).filter(id => !id.startsWith('project:') || pinned.includes(id))
    return [...order.slice(0, 2), ...pinned.filter(id => !order.includes(id)), ...order.slice(2)]
  }
  const attachment = '99999999-9999-4999-8999-999999999999'
  return { state, respond: async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/v1/billing-platform/announcements/banner') return route.fulfill({ json: { data: null } })
      if (path === '/api/v1/identity/themes') return route.fulfill({ json: { data: { themes: [], effectiveDefault: 'nessie',
        organizationDefault: null, teamDefault: null, canManageOrganization: false, canManageTeam: false } } })
      if (path === `/api/attachments/${attachment}`) return route.fulfill({ contentType: 'image/svg+xml', body:
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#16a34a"/>'
          + '<circle cx="16" cy="16" r="10" fill="#f97316"/></svg>' })
      const saving = path === '/api/auth/me/navigation-sections' && request.method() === 'PATCH'
      if (saving) {
        if (state.fail) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
        const input = request.postDataJSON()
        state.writes.push(input)
        state.order = input.order
        state.pinned = input.order.filter(id => id.startsWith('project:')).map(id => id.slice(8))
      }
      const resolvedRequest = saving ? { url: () => new URL('/api/auth/me', request.url()).href, method: () => 'GET' } : request
      return base.respond({ request: () => resolvedRequest, fulfill: (options) => {
        const body = options.json ?? (options.body ? JSON.parse(options.body) : null)
        if (body && path.startsWith('/api/auth/me')) {
          body.data.user.superAdmin = state.superAdmin === true
          body.data.user.preferences.navigationSections = { [ids.team]: navigationOrder(), [otherTeam]: [`project:${otherProject}`] }
        }
        if (body && path === '/api/v1/tasks/projects') {
          if (!state.accessible) body.data = []
          else for (const project of body.data) {
            project.avatarEmoji = state.identity === 'folder' ? null : '🚀'
            project.avatarAttachmentId = state.identity === 'image' ? attachment : null
          }
          if (state.accessible && body.data[0]) {
            for (let index = 0; index < state.extraProjects; index++) body.data.push({ ...body.data[0],
              id: `11111111-1111-4111-8111-${String(index + 200).padStart(12, '0')}`, name: `Delivery ${index + 2}` })
          }
        }
        return route.fulfill(body ? { ...options, body: undefined, json: body } : options)
      } })
    } }

}

import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'
export { ids }
export const otherTeam = '11111111-1111-4111-8111-000000000900'
const otherProject = '11111111-1111-4111-8111-000000000901'

/** Synthetic account boundary shared by the browser and native WebView checks. */
export const createProjectShortcutFixtures = (initial = {}) => {
  const base = createReadCacheFixtures()
  const state = { pinned: [], writes: [], fail: false, accessible: true, identity: 'emoji', extraProjects: 0, ...initial }
  const attachment = '99999999-9999-4999-8999-999999999999'
  return { state, respond: async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/announcements/banner') return route.fulfill({ json: { data: null } })
      if (path === '/api/themes') return route.fulfill({ json: { data: { themes: [], effectiveDefault: 'nessie',
        organizationDefault: null, teamDefault: null, canManageOrganization: false, canManageTeam: false } } })
      if (path === `/api/attachments/${attachment}`) return route.fulfill({ contentType: 'image/svg+xml', body:
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#16a34a"/>'
          + '<circle cx="16" cy="16" r="10" fill="#f97316"/></svg>' })
      if (path === '/api/auth/me/preferences' && request.method() === 'PATCH') {
        if (state.fail) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
        state.writes.push(request.postDataJSON().navigationProjects)
        state.pinned = request.postDataJSON().navigationProjects?.[ids.team] ?? state.pinned
      }
      return base.respond({ request: () => request, fulfill: (options) => {
        const body = options.json ?? (options.body ? JSON.parse(options.body) : null)
        if (body && path.startsWith('/api/auth/me')) {
          body.data.user.superAdmin = state.superAdmin === true
          body.data.user.preferences.navigationProjects = { [ids.team]: state.pinned, [otherTeam]: [otherProject] }
        }
        if (body && path === '/api/projects') {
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

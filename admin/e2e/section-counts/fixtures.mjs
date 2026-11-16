// Route-mocked reads for the section-count suite. The shell is the read-cache
// fixture's; this adds the two section numbers, a reader who may or may not
// have Dev, and one contact form with messages nobody has opened.
import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

const at = '2026-11-16T10:00:00.000Z'

export const COUNTS = { comms: 3, dev: 2 }
export const UNREAD_SUBMISSIONS = 4

/** `superAdmin`: Dev is a superuser preview, so only such a reader has the section. */
export const createSectionCountFixtures = ({ superAdmin = true } = {}) => {
  const base = createReadCacheFixtures()
  const counted = []
  const respond = async (route) => {
    const path = new URL(route.request().url()).pathname
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/auth/me') return json({
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
      context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.project, teamId: ids.team },
      session: { issuedAt: at, sessionId: '11111111-1111-4111-8111-000000000100' },
      user: {
        id: ids.user, displayName: 'Reader', email: 'reader@example.test', roleIds: ['owner'], superAdmin,
        preferences: { navigationStyle: 'tree' },
      },
    })
    if (path === '/api/comms/conversations/attention-count') {
      counted.push(path)
      return json({ count: COUNTS.comms })
    }
    if (path === '/api/executor-sessions/waiting-count') {
      counted.push(path)
      return json({ count: COUNTS.dev })
    }
    return base.respond(route)
  }
  return { counted, respond }
}

/** One installed contact form; the Clients menu sums `counts.unread` over the team's forms. */
export const contactForm = {
  blocked: null, buttonLabel: 'Send', challenge: false, channel: true,
  counts: { total: 6, unread: UNREAD_SUBMISSIONS }, createdAt: at, description: '',
  fields: [
    { help: '', kind: 'email', label: 'Email', options: [], propertyKey: 'email', required: true, tag: 'EMAIL' },
    { help: '', kind: 'textarea', label: 'Message', options: [], propertyKey: null, required: true, tag: 'MESSAGE' },
  ],
  id: 'cccccccc-cccc-4ccc-8ccc-00000000f001', installation: null, language: 'en-GB',
  listId: 'cccccccc-cccc-4ccc-8ccc-00000000f002', name: 'Website contact', notify: null,
  redirectUrl: null, style: 'classic', successMessage: '', title: 'Get in touch', updatedAt: at,
}

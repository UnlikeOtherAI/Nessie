import { isDeepStrictEqual } from 'node:util'

export function createNewsletterDraft() {
  const standing = '/api/v1/comms/newsletter/records/person-1'
  const suppressionId = '30000000-0000-4000-8000-000000000043'
  const remove = '/api/v1/comms/newsletter/suppressions/' + suppressionId
  let consent = { state: 'not_confirmed', at: null, source: null }
  let suppressed = true
  const home = '/api/v1/comms/newsletter/campaigns'
  const id = 'c0000000-0000-4000-8000-000000000003'
  const path = home + '/' + id
  const at = '2026-11-04T10:30:00.000Z'
  const summary = { id, name: 'Studio print notes', status: 'draft', hasContent: true, subject: 'Print notes',
    previewText: '', fromName: 'Example Studio', agentId: null, sender: null, listId: null, counts: null,
    createdAt: at, updatedAt: at, sentAt: null, scheduledFor: null, completedAt: null, paused: null, resend: null, contentRevision: 1 }
  const content = { root: { props: { accentColor: '#4f46e5', backgroundColor: '#f3f4f6', fontFamily: 'Inter', textColor: '#1f2937' } },
    content: [
      { type: 'Heading', props: { id: 'Heading-studio', align: 'left', level: 'h1', text: 'Studio proofs' } },
      { type: 'Text', props: { id: 'Text-studio', html: '<p>Review <em>studio</em> proofs</p>' } },
    ] }
  return (route, request) => {
    const { pathname } = new URL(request.url())
    const json = data => route.fulfill({ json: { data } })
    const error = (status, code) => route.fulfill({ status, json: { error: { code, message: code } } })
    const row = () => ({ ...summary, content, sendContext: null })
    const method = request.method()
    if (method === 'GET' && pathname === standing) return json({
      consent, recent: [], skipped: suppressed ? [{
        id: suppressionId, at, email: 'casey@example.test', kind: 'bounced', list: null, reason: null,
      }] : [],
    })
    if (pathname === standing + '/consent' && method === 'PUT') {
      const input = request.postDataJSON()
      if (!['confirmed', 'declined', 'not_confirmed'].includes(input.state)
        || (input.state === 'confirmed' && !input.reason?.trim())) return error(400, 'INVALID_CONSENT')
      consent = { state: input.state, at, source: 'manual' }
      return json(consent)
    }
    if (pathname === remove && method === 'DELETE' && request.postDataJSON().delete === true && suppressed) {
      suppressed = false
      return route.fulfill({ status: 204, body: '' })
    }
    if (pathname !== home && !pathname.startsWith(home + '/')) return false
    if (method === 'GET' && pathname === home) return json({ campaigns: [summary] })
    if (method === 'GET' && pathname === path) return json(row())
    if (method === 'PATCH' && pathname === path) {
      const fields = request.postDataJSON()
      if (!fields || !Object.keys(fields).length || Object.entries(fields).some(([key, value]) =>
        !['subject', 'previewText'].includes(key) || typeof value !== 'string' || value.length > 200)) {
        return error(400, 'INVALID_DRAFT_FIELDS')
      }
      Object.assign(summary, fields, { updatedAt: new Date().toISOString() })
      return json(row())
    }
    if (method === 'PUT' && pathname === path + '/content') {
      const input = request.postDataJSON()
      if (input?.baseRevision !== summary.contentRevision) return error(409, 'NEWSLETTER_CONTENT_CONFLICT')
      const [heading, paragraph] = content.content
      const text = input.content?.content?.[0]?.props?.text
      const html = input.content?.content?.[1]?.props?.html
      if (typeof text !== 'string' || typeof html !== 'string' || !isDeepStrictEqual(input.content, {
        root: content.root, content: [
          { ...heading, props: { ...heading.props, text } },
          { ...paragraph, props: { ...paragraph.props, html } },
        ],
      })) return error(400, 'INVALID_CONTENT')
      heading.props.text = text
      paragraph.props.html = html
      summary.updatedAt = new Date().toISOString()
      return json({ contentRevision: ++summary.contentRevision })
    }
    return error(method === 'GET' ? 404 : 403, method === 'GET' ? 'NOT_FOUND' : 'FIXTURE_ACTION_DISABLED')
  }
}

import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

const templateId = '78000000-0000-4000-8000-000000000001'
const now = '2026-10-23T09:00:00.000Z'
const designerPath = '/admin/automations/workflows/designer'

/** Actual workflow designer and its real autosave conflict path. */
export const createWorkflowHeaderFixture = ({ state = 'saved' } = {}) => {
  if (!['new', 'conflict', 'saved'].includes(state)) throw new Error(`Unknown workflow state: ${state}`)
  const fallback = createReadCacheFixtures({ navigationStyle: 'classic' })
  let template = {
    id: templateId, organizationId: ids.org, name: 'Delivery review', version: 3, source: 'authored',
    createdByActorId: ids.user, createdByActorType: 'user', createdAt: now, updatedAt: now,
    bindingSchema: {}, variableSchema: {}, requiredEnvironmentTemplateIds: [],
    graph: { steps: [{ id: 'read', type: 'tool_call', title: 'Read delivery notes', input: {
      toolName: 'web_fetch', url: 'https://example.com/delivery', workflowDesigner: {
        config: { toolName: 'web_fetch', url: 'https://example.com/delivery' },
        outgoingNodeIds: [], position: { x: 380, y: 160 }, sourceId: 'web_fetch', meta: 'safe',
      },
    } }] },
    triggers: [{ id: 'start', type: 'manual', sourceId: 'manual', config: {}, name: 'Manual trigger',
      title: 'Manual trigger', meta: 'manual', position: { x: 80, y: 160 }, targetNodeIds: ['read'] }],
  }
  const writes = []
  const respond = async (route, request = route.request()) => {
    const path = new URL(request.url()).pathname
    const method = request.method()
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/v1/integrations/tools') return json([{ id: 'web_fetch', label: 'Fetch a web page',
      description: 'Reads a page.', builtin: true, enabled: true, safe: true }])
    if (path === '/api/v1/integrations/mcp/tools' || path === '/api/v1/agents') return json([])
    if (path === '/api/v1/identity/organizations/current') return json({
      id: ids.org, name: 'Delivery team', administration: { status: 'allowed' }, role: 'owner',
      logoAttachmentId: null, nameManagedExternally: false, stripImageMetadata: false,
    })
    if (path === '/api/v1/workflows/workflow-installations') return json([])
    if (path.endsWith('/step-samples')) return route.fulfill({ status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'No recorded step samples.' } } })
    if (path === '/api/v1/workflows' && method === 'GET') return json(state === 'new' ? [] : [template])
    if (path === `/api/v1/workflows/${templateId}` && method === 'GET') return json(template)
    if ((path === '/api/v1/workflows' && method === 'POST') || (path === `/api/v1/workflows/${templateId}` && method === 'PUT')) {
      const body = request.postDataJSON()
      writes.push({ path, method, body })
      if (state === 'conflict' && method === 'PUT' && request.headers()['if-match']) return route.fulfill({
        status: 409, json: { error: { code: 'WORKFLOW_TEMPLATE_VERSION_CONFLICT', message: 'A newer version exists.' } },
      })
      template = { ...template, ...body, version: template.version + 1 }
      return json(template)
    }
    return fallback.respond(route)
  }
  return { respond, path: state === 'new' ? designerPath : `${designerPath}/${templateId}`, writes,
    setup: state === 'conflict'
      ? 'Edit the workflow name, then wait for the autosave conflict actions. GET alone does not create a conflict.'
      : 'Open the actual designer and wait for the canvas and header to settle.' }
}

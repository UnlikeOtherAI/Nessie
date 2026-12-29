import type { ApiClient } from '@nessie/client-core'
import { AGENT_ID, ORG, PROJECT } from './fixture-data'

/**
 * The whole agent page over synthetic data (`&page=1`), for drawing and
 * checking its tabs. `&state=` picks who is looking and what is wrong:
 * `working` (a run is live), `attention` (its model is gone, its mailbox is
 * suspended and runs have failed), `helper` (an agent another agent made),
 * `todos-off`, `activity-loading`, `activity-retry`, `helpers-retry` (the first reads fail) or
 * `message-retry` (an empty visible page with an older page, each read refused once).
 * `docs=loading|error` sets the read behind its instructions.
 * `&readonly=1` and `&builtin=1` are the fixture's own reader and built-in.
 * `&recruit=` makes it a hired Sales Director whose "Getting started" list is
 * `manager` (mixed rows a manager can do), `member` (mixed rows, most of them
 * someone else's to do) or `ready` (every step done); without it the agent is
 * no recruit. `&clientsChannels=` is its Access tab's Clients channels read:
 * `mixed`, `loading`, `error` or, by default, none.
 */
const params = new URLSearchParams(location.search)
const state = params.get('state') ?? 'ready'
const docs = params.get('docs') ?? 'ready'
const PARENT = '73000000-0000-4000-8000-000000000001'
const CHANNEL = '73000000-0000-4000-8000-000000000002'
const SUPPORT = '73000000-0000-4000-8000-000000000003'
const SKILL_CATEGORY = '73000000-0000-4000-8000-000000000010'
const now = '2026-11-09T09:30:00.000Z'
const recruit = params.get('recruit')
const clientsChannels = params.get('clientsChannels') ?? 'none'
const WEBSITE = '73000000-0000-4000-8000-000000000020'
const MAILBOX = '73000000-0000-4000-8000-000000000021'
const FACEBOOK = '73000000-0000-4000-8000-000000000022'
const INSTAGRAM = '73000000-0000-4000-8000-000000000023'
const SMS = '73000000-0000-4000-8000-000000000024'
const SALES_SKILL = '73000000-0000-4000-8000-000000000025'
const TEMPLATE = '73000000-0000-4000-8000-000000000026'
export const TEMPLATE_GATE = {
  action: 'agent.todo_template.publish', approvalId: '73000000-0000-4000-8000-000000000027', status: 'pending',
}
export const MAIL_GATE = {
  action: 'tool.invoke', approvalId: '73000000-0000-4000-8000-000000000030', status: 'pending', toolName: 'email_send',
}

/** A hired Sales Director's setup, as `GET /api/v1/agents/recruits/agents/:id/setup` reads it live. */
const recruitSetup = () => {
  if (!recruit) return { items: [], recruitKey: null }
  const ready = recruit === 'ready'
  const manager = recruit === 'manager'
  return { recruitKey: 'sales-director', items: [
    { kind: 'project_channel', done: ready || manager, canAct: manager, channelId: ready || manager ? CHANNEL : null },
    { kind: 'clients_role', done: ready, canAct: manager, endpointId: ready ? WEBSITE : INSTAGRAM, needsRenewal: !ready },
    { kind: 'research', done: ready, canAct: manager, available: !manager },
    { kind: 'client_records_connected', done: true, canAct: manager },
    { kind: 'client_records', done: ready, canAct: manager },
    // Only a platform superuser is shown the unpublished skill; the fixture's manager is one.
    ...(manager ? [{ kind: 'skill_published', done: false, skillId: SALES_SKILL }] : []),
  ] }
}

/** The Clients channels the agent is on, one in each state its Access tab draws. */
const channelRows = () => [
  { endpointId: WEBSITE, label: 'kilomayo.example', provider: 'web', status: 'active', mode: 'auto', authorized: true,
    hasInstructions: true, websiteChat: { answerFolders: [{ spaceId: '73000000-0000-4000-8000-000000000030',
      name: 'Help centre' }, { spaceId: '73000000-0000-4000-8000-000000000031', name: 'Delivery prices' }],
    autoRepliesPerDay: 200, autoRepliesToday: 12, autoRepliesPaused: false } },
  { endpointId: MAILBOX, label: 'orders@kilomayo.example', provider: 'email', status: 'active', mode: 'draft',
    authorized: true, hasInstructions: false, websiteChat: null },
  { endpointId: FACEBOOK, label: 'Kilo Mayo', provider: 'facebook', status: 'read_only', mode: 'on_request',
    authorized: true, hasInstructions: false, websiteChat: null },
  { endpointId: INSTAGRAM, label: '@kilomayo', provider: 'instagram', status: 'active', mode: 'auto',
    authorized: false, hasInstructions: true, websiteChat: null },
  { endpointId: SMS, label: '+44 7700 900123', provider: 'sms', status: 'active', mode: 'read', authorized: true,
    hasInstructions: false, websiteChat: null },
]

const INSTRUCTIONS = [
  'You answer customers\' questions about delivery times for Kilo Mayo.',
  '',
  '- Look the order up before you answer, and give the date the carrier gives.',
  '- If an order has gone missing, say so plainly and hand over to a person.',
  '- Keep replies short and friendly.',
].join('\n')

const channel = (id: string, label: string) => ({
  id, label, name: label, type: 'channel', projectId: PROJECT, memberUserIds: [], agentIds: [AGENT_ID],
  visibility: 'public', createdAt: now, updatedAt: now,
})

export const withAgentPageAnswers = (base: ApiClient): ApiClient => {
  const builtIn = params.get('builtin') === '1'
  let activityUnavailable = state === 'activity-retry'
  let failuresUnavailable = state === 'activity-retry'
  let helpersUnavailable = state === 'helpers-retry'
  let categoriesUnavailable = state === 'skill-categories-retry'
  let approvalUnavailable = state === 'approval-retry'
  const refusedMessages = new Set(['', 'older', 'newer'])
  const get = async (path: string): Promise<unknown> => {
    const url = new URL(path, location.origin)
    const agentPath = `/api/v1/agents/${AGENT_ID}`
    switch (url.pathname) {
      case agentPath: {
        const stored = await base.get(path) as Record<string, unknown>
        return {
          ...stored,
          channelIds: builtIn ? [] : [CHANNEL, SUPPORT],
          ...(state === 'working' ? { status: 'executing' } : {}),
          ...(state === 'helper' ? { parentAgentId: PARENT } : {}),
          ...(state === 'attention' ? { model: 'retired-model', provider: 'openai' } : {}),
        }
      }
      case '/api/v1/agents':
        return state === 'helper'
          ? [{ ...(await base.get(agentPath) as object), id: PARENT, name: 'Support Lead' }]
          : base.get(path)
      case `${agentPath}/status`:
        return state === 'working' ? { currentRunId: '73000000-0000-4000-8000-000000000009', currentToolName: 'web_search' } : null
      case `${agentPath}/docs`:
        if (docs === 'loading') return new Promise(() => undefined)
        if (docs === 'error') throw new Error('The documents service is unavailable.')
        return {
          ...(await base.get(path) as object),
          coreDocuments: [
            { markdown: INSTRUCTIONS, role: 'identity' },
            { markdown: 'Warm and brief. No exclamation marks.', role: 'working_rules' },
          ],
        }
      case `${agentPath}/mailbox`:
        return builtIn ? null : {
          address: 'delivery-helper@kilomayo.example', agentId: AGENT_ID,
          status: state === 'attention' ? 'suspended' : 'active',
          statusReason: state === 'attention' ? 'too many bounced messages' : null,
        }
      case `${agentPath}/run-failures`:
        if (state === 'activity-loading') return new Promise(() => undefined)
        if (failuresUnavailable) {
          failuresUnavailable = false
          throw new Error('Could not read failures.')
        }
        return { failures: state === 'attention' || state === 'activity-retry' ? [
          { failedAt: '2026-11-09T06:00:00.000Z', message: 'The carrier lookup timed out.', runId: '73000000-0000-4000-8000-00000000000a' },
          { failedAt: '2026-11-08T06:00:00.000Z', message: 'The carrier lookup timed out.', runId: '73000000-0000-4000-8000-00000000000b' },
        ] : [] }
      case `${agentPath}/skills`:
        return { canEdit: params.get('readonly') !== '1' && !builtIn, effective: [], mode: 'all_published', revision: 1,
          selections: [], supported: true, unavailableSelections: [] }
      case `${agentPath}/skills/catalogue`: {
        const search = url.searchParams.get('query')?.trim().toLowerCase() ?? ''
        const category = url.searchParams.get('categoryId')
        return [
          { category: 'Writing', categoryId: SKILL_CATEGORY, classification: 'nessie_made', defaultLoadMode: 'available',
            description: 'Plain, direct writing for messages and documents.', id: '73000000-0000-4000-8000-000000000011',
            name: 'Unslop', releaseId: '73000000-0000-4000-8000-000000000012', slug: 'unslop', source: null },
          { category: 'Writing', categoryId: SKILL_CATEGORY, classification: 'checked', defaultLoadMode: null,
            description: 'How to answer a customer who is waiting for a delivery.',
            id: '73000000-0000-4000-8000-000000000013', name: 'Delivery replies',
            releaseId: '73000000-0000-4000-8000-000000000014', slug: 'delivery-replies', source: null },
        ].filter(row => (!category || category === row.categoryId)
          && `${row.name} ${row.description}`.toLowerCase().includes(search))
      }
      case `${agentPath}/skills/categories`:
        if (categoriesUnavailable) {
          categoriesUnavailable = false
          throw new Error('Could not read skill categories.')
        }
        return [{ archivedAt: null, id: SKILL_CATEGORY, name: 'Writing', position: 0, revision: 1, slug: 'writing' }]
      case `/api/v1/agents/recruits/agents/${AGENT_ID}/setup`: return recruitSetup()
      case `${agentPath}/clients-channels`:
        if (clientsChannels === 'loading') return new Promise(() => undefined)
        if (clientsChannels === 'error') throw new Error('The Clients channels read is unavailable.')
        return { channels: clientsChannels === 'mixed' ? channelRows() : [] }
      case `${agentPath}/activity`: {
        if (state === 'activity-loading') return new Promise(() => undefined)
        if (activityUnavailable) {
          activityUnavailable = false
          throw new Error('Could not read activity.')
        }
        const call = { runId: '73000000-0000-4000-8000-00000000000a', startedAt: now, attachments: [] }
        return { agentId: AGENT_ID, status: 'idle', subAgents: [], recentToolCalls: state === 'activity-retry' ? [
          { ...call, toolName: 'kb_search', success: true, inputSummary: 'Delivery times', endedAt: now, durationMs: 0 },
          { ...call, toolName: 'web_search', success: false, inputSummary: 'Carrier lookup', endedAt: now },
          { ...call, toolName: 'list_docs', success: true, inputSummary: 'Carriers',
            endedAt: '2026-11-09T09:30:00.042Z', durationMs: 42 },
        ] : [] }
      }
      case `${agentPath}/children`:
        if (state === 'activity-loading') return new Promise(() => undefined)
        if (helpersUnavailable) {
          helpersUnavailable = false
          throw new Error('Could not read helpers.')
        }
        return state === 'helpers-retry' ? [
          { agentId: '73000000-0000-4000-8000-000000000031', createdAt: now, name: 'Delivery researcher',
            parentAgentId: AGENT_ID, purpose: 'Check the delivery time', status: 'idle' },
          { agentId: '73000000-0000-4000-8000-000000000032', createdAt: now, name: 'Carrier reviewer',
            parentAgentId: AGENT_ID, status: 'idle' },
        ] : []
      case `${agentPath}/conversations`: return []
      case `${agentPath}/communications`: return { items: [] }
      case `/api/v1/workflows/approvals/${TEMPLATE_GATE.approvalId}`:
      case `/api/v1/workflows/approvals/${MAIL_GATE.approvalId}`:
        if (approvalUnavailable) {
          approvalUnavailable = false
          throw new Error('Approval read unavailable.')
        }
        if (url.pathname.endsWith(MAIL_GATE.approvalId)) {
          return { action: MAIL_GATE.action, agentId: AGENT_ID, id: MAIL_GATE.approvalId, status: 'expired',
            toolName: MAIL_GATE.toolName }
        }
        return {
          action: TEMPLATE_GATE.action, agentId: state === 'missing-agent' ? null : AGENT_ID,
          context: { templateId: TEMPLATE, version: 1 }, id: TEMPLATE_GATE.approvalId, status: 'pending',
        }
      case `${agentPath}/todo-items`: return params.get('at') === '/template-approval' ? [{
        kind: 'template',
        template: {
          agentId: AGENT_ID, authorType: 'agent', createdAt: now, createdByUserId: null, description: null,
          id: TEMPLATE, name: 'Review delayed deliveries', organizationId: ORG,
          proposedByRunId: '73000000-0000-4000-8000-000000000028', status: 'draft',
          steps: [{ instructions: 'Check the latest updates.', key: 'check', title: 'Check delivery status' }],
          updatedAt: now, version: 1, visibility: 'team',
        },
      }] : []
      case `${agentPath}/triggers/activity`: return []
      case `${agentPath}/specialists`:
      case `${agentPath}/specialist-team`:
        return {
          agentId: AGENT_ID, assignments: [], canEdit: true, edges: [], jobs: [], nodes: [],
          rootAgentId: AGENT_ID, rootRunId: null, truncated: false,
        }
      case '/api/v1/messaging/channels': return [channel(CHANNEL, 'deliveries'), channel(SUPPORT, 'support')]
      case '/api/v1/tasks/projects': return [{ id: PROJECT, name: 'Customer care' }]
      case '/api/v1/identity/accounts/access-check-capability': return { allowed: false }
      default: return base.get(path)
    }
  }
  return {
    ...base,
    get,
    getPage: async (path: string) => {
      const url = new URL(path, location.origin)
      if (state === 'message-retry' && url.pathname === `/api/v1/agents/${AGENT_ID}/messages`) {
        const cursor = url.searchParams.get('cursor') ?? ''
        if (refusedMessages.delete(cursor)) throw new Error('Message read unavailable.')
        if (cursor !== 'older') return {
          data: { items: [] }, meta: { hasMore: true, nextCursor: 'older', prevCursor: null },
        }
        return {
          data: { items: [{
            contentPreview: 'Older delivery update', fullContent: 'Older delivery update',
            messageId: '73000000-0000-4000-8000-000000000029', role: 'assistant', threadId: null, timestamp: now,
          }] },
          meta: { hasMore: false, nextCursor: null, prevCursor: 'newer' },
        }
      }
      return { data: await get(path), meta: { hasMore: false } }
    },
  } as unknown as ApiClient
}

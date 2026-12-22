import { NATIVE_UUID_RE } from './chat-location'
import {
  agentParams, automationParams, financeParams, segmentMatches, paginationField, skillPagination, slugPattern,
} from './native-admin-path'

/** Only addresses with an installed native presenter and a matching data source.
 * The Admin menu itself uses MenuColumn. Client tools use the Clients registry.
 * Older binaries never claim a page added in a later version of this list. */
export const NATIVE_ADMIN_PAGES = {
  agents: '/admin/agents',
  agent: '/admin/agents/:agentId',
  workflowDesigner: '/admin/automations/workflows/designer/:workflowTemplateId',
  newWorkflow: '/admin/automations/workflows/designer',
  newAgent: '/admin/agents/new',
  finance: '/admin/finance',
  automations: '/admin/automations',
  trigger: '/admin/automations/triggers/:triggerId',
  people: '/admin/people',
  billing: '/admin/billing',
  organisation: '/admin/organisation',
  security: '/admin/security',
  app: '/admin/apps/:slug',
  accessRules: '/admin/advanced/access-rules',
  appearance: '/admin/personal/appearance',
  profile: '/admin/personal/profile',
  computer: '/admin/computers/:executorId',
  personalComputers: '/admin/personal/computers',
  computers: '/admin/computers',
  team: '/admin/teams/:teamId',
  debug: '/admin/advanced/debug',
  personalAccounts: '/admin/personal/accounts',
  newPhoneNumber: '/admin/phone-numbers/new',
  phoneApplication: '/admin/phone-numbers/applications/:applicationId',
  emailAddresses: '/admin/email-addresses',
  connections: '/admin/connections',
  newEmail: '/admin/email-addresses/new',
  emailAccount: '/admin/email-addresses/:accountId',
  companyAccount: '/admin/connections/:accountId',
  googleAccount: '/admin/personal/google/:accountId',
  personalAccount: '/admin/personal/accounts/:accountId',
  models: '/admin/models',
  superModels: '/admin/advanced/models',
  modelProfiles: '/admin/advanced/model-profiles',
  skillPage: '/admin/advanced/skills/:skillId/pages/:pageId',
  skill: '/admin/advanced/skills/:skillId',
  skills: '/admin/advanced/skills',
  announcements: '/admin/advanced/announcements',
  push: '/admin/advanced/push',
  cloudBrowsers: '/admin/advanced/browsers',
  tools: '/admin/advanced/tools',
  toolDetail: '/admin/advanced/tools/:toolId',
  usage: '/admin/usage',
  pricing: '/admin/advanced/pricing',
  batch: '/admin/automations/batch-jobs/:taskSetId',
  newBatch: '/admin/automations/batch-jobs/new',
  integration: '/admin/apps/integrations/:slug',
  teamPhoneNumber: '/admin/teams/:teamId/phone-numbers/:numberId',
  phoneNumber: '/admin/phone-numbers/:numberId',
  phoneNumbers: '/admin/phone-numbers',
  google: '/admin/personal/google',
  apps: '/admin/apps',
  agentPublish: '/admin/agents/:agentId/publish',
  agentMailbox: '/admin/agents/:agentId/mailbox',
  agentTodo: '/admin/agents/:agentId/todos/:todoId',
  agentTodoTemplate: '/admin/agents/:agentId/todo-templates/:templateId',
  agentHistory: '/admin/agents/:agentId/communications',
  agentExchange: '/admin/agents/:agentId/communications/:communicationId',
  agentStore: '/admin/agent-store',
  storeListing: '/admin/agent-store/:slug',
  siteAgents: '/admin/site-agents',
  newSiteAgent: '/admin/site-agents/new',
  siteAgent: '/admin/site-agents/:installationId',
  computerSessions: '/admin/computers/sessions',
  computerSession: '/admin/computers/:executorId/sessions/:sessionId',
  overview: '/admin/overview',
  supervisedConversations: '/admin/people/:userId/conversations',
  teams: '/admin/teams',
  enterprise: '/admin/enterprise',
  billingCycles: '/admin/billing/cycles',
  billingInvoices: '/admin/billing/invoices',
  program: '/admin/security/programs/:credentialId',
  notifications: '/admin/personal/notifications',
  statuses: '/admin/personal/status',
  status: '/admin/personal/status/:statusId',
  personalProgram: '/admin/personal/security/programs/:credentialId',
  auditEntry: '/admin/security/audit/:entryId',
  templates: '/admin/advanced/agent-templates',
  template: '/admin/advanced/agent-templates/:key',
  newTemplateMember: '/admin/advanced/agent-templates/:key/add-agent',
  templateMember: '/admin/advanced/agent-templates/:key/agents/:memberId',
  storeSubmission: '/admin/advanced/agent-store-review/:versionId',
  storeReview: '/admin/advanced/agent-store-review',
  toolFeedback: '/admin/advanced/tool-feedback',
  feedbackReport: '/admin/advanced/tool-feedback/:reportId',
  opsHealth: '/admin/advanced/health',
  telemetry: '/admin/advanced/telemetry',
  safeguarding: '/admin/advanced/safeguarding',
  safeguardingCase: '/admin/advanced/safeguarding/:caseId',
  superUsers: '/admin/advanced/super-users',
} as const

export type NativeAdminPage = keyof typeof NATIVE_ADMIN_PAGES

export function nativeAdminPage(address: string): NativeAdminPage | undefined {
  if (!address.startsWith('/admin/') || /[#\\\u0000-\u001f]/.test(address)) return
  const [path, query] = address.split(/\?(.*)/s, 2)
  if (!path) return
  const page = (Object.keys(NATIVE_ADMIN_PAGES) as NativeAdminPage[]).find(id => {
    const template = NATIVE_ADMIN_PAGES[id]
    if (template === path) return !template.includes(':')
    if (!template.includes(':')) return false
    const parts = path.split('/')
    const pattern = template.split('/')
    return pattern.length === parts.length && pattern.every((part, index) => segmentMatches(part, parts[index]))
  })
  if (!page || !query) return page
  const params = new URLSearchParams(query)
  if (page === 'google') {
    if (params.size === 1 && params.get('connected') === 'google') return page
    if (params.size === 2 && params.get('provider') === 'google'
      && /^[a-z_]{1,40}$/.test(params.get('error') ?? '')) return page
    return
  }
  if (page === 'phoneNumbers') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tab' && ['numbers', 'applications', 'calls'].includes(value)) continue
      if (key === 'uoa_billing' && ['recurring_addon_success', 'recurring_addon_cancel'].includes(value)) continue
      return
    }
    return page
  }
  if (page === 'newBatch' || page === 'batch') {
    const create = page === 'newBatch'
    if (create && (params.has('sourcePageId') !== params.has('sourceVersionId')
      || params.has('format') && !params.has('sourcePageId'))) return
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (create && ['sourcePageId', 'sourceVersionId'].includes(key) && NATIVE_UUID_RE.test(value)) continue
      if (create && key === 'format' && ['csv', 'tsv', 'xlsx', 'sqlite', 'json', 'jsonl'].includes(value)) continue
      if (!create && key === 'item' && NATIVE_UUID_RE.test(value)) continue
      if (!create && key === 'scope' && value === path.split('/').at(-1)) continue
      const prefix = ['file-spaces-', 'folder-spaces-', ...(!create ? ['prerequisites-', ''] : [])]
        .find(name => key.startsWith(name))
      if (prefix === undefined) return
      const field = key.slice(prefix.length)
      if (paginationField(field, value)) continue
      return
    }
    return page
  }
  if (page === 'pricing') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1 || !paginationField(key, value)) return
    }
    return page
  }
  if (page === 'usage') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'by' && ['team', 'agent', 'person'].includes(value)) continue
      if (key === 'period' && ['week', 'month', 'year'].includes(value)) continue
      return
    }
    return page
  }
  if (page === 'tools') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'source' && ['all', 'builtin', 'custom', 'mcp-remote', 'interactive-session', 'danger'].includes(value)) continue
      if (key === 'status' && ['all', 'active', 'pending_review', 'disabled'].includes(value)) continue
      if (key === 'search' && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value)) continue
      if ((key === 'instance' || key === 'deepWaterInstance') && NATIVE_UUID_RE.test(value)) continue
      return
    }
    return page
  }
  if (page === 'announcements') {
    const tab = params.get('tab')
    if (params.size === 1 && (tab === 'strip' || tab === 'news')) return page
    if (params.size === 2 && tab === 'news' && NATIVE_UUID_RE.test(params.get('article') ?? '')) return page
    return
  }
  if (page === 'skills' || page === 'skill' || page === 'skillPage') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1 || /[\u0000-\u001f]/.test(value)) return
      if (page === 'skills') {
        if (key === 'categoryId' && NATIVE_UUID_RE.test(value)) continue
        if (key === 'category' && value.length > 0 && value.length <= 120) continue
        if (key === 'status' && ['draft', 'published'].includes(value)) continue
        if (key === 'query' && value.length <= 200) continue
        if (skillPagination(key, value)) continue
      } else if (page === 'skill') {
        if (key === 'folder' && NATIVE_UUID_RE.test(value)) continue
        if (key === 'edit' && value === 'new') continue
        if (key === 'title' && params.get('edit') === 'new' && value.length <= 160) continue
      } else {
        if (key === 'history' && value === '1' && !params.has('edit')) continue
        if (key === 'edit' && value === '1') continue
        if (key.startsWith('history-') && skillPagination(key.slice(8), value)) continue
      }
      return
    }
    return page
  }
  if (page === 'superModels') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tab' && ['global', 'eu', 'us', 'models'].includes(value)) continue
      if (key === 'model' && value.length <= 500 && !/[\u0000-\u001f]/.test(value)) continue
      if ((key === 'page' || key === 'limit') && paginationField(key, value)) continue
      return
    }
    return page
  }
  if (page === 'models') {
    for (const [key, value] of params) {
      if (key !== 'tab' || params.getAll(key).length !== 1 || !['models', 'audio'].includes(value)) return
    }
    return page
  }
  if (page === 'googleAccount' || page === 'personalAccount') {
    return params.size === 1 && params.get('reviewChannel') === 'team' ? page : undefined
  }
  if (page === 'newEmail') return params.size === 1 && params.get('clients') === '1' ? page : undefined
  if (page === 'emailAddresses') {
    return params.size === 1 && ['addresses', 'signature'].includes(params.get('tab') ?? '') ? page : undefined
  }
  if (page === 'phoneApplication') {
    return params.size === 1 && ['requirements', 'verification', 'review', 'chooseNumber'].includes(params.get('step') ?? '')
      ? page : undefined
  }
  if (page === 'newPhoneNumber') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'country' && /^[A-Z]{2}$/.test(value)) continue
      if (['business', 'application'].includes(key) && NATIVE_UUID_RE.test(value)) continue
      if (key === 'step' && ['country', 'business', 'requirements', 'verification', 'review', 'chooseNumber']
        .includes(value)) continue
      if (key === 'operation' && params.has('country') && params.has('application')) {
        const ids = value.split(',')
        if (ids.every(id => NATIVE_UUID_RE.test(id)) && new Set(ids).size === ids.length) continue
      }
      return
    }
    return page
  }
  if (page === 'personalAccounts') {
    const tab = params.get('tab')
    if (tab !== null && !['mail', 'chat', 'tickets', 'browsers', 'ai', 'apps'].includes(tab)) return
    if (params.size === 1 && tab) return page
    if (params.size === 2 && tab === 'tickets' && /^[A-Za-z0-9_-]{43}$/.test(params.get('boardState') ?? '')) return page
    const providers = ['google', 'slack', 'microsoft']
    if (params.size === 1 && providers.includes(params.get('connected') ?? '')) return page
    if (params.size === 2 && providers.includes(params.get('provider') ?? '')
      && /^[a-z_]{1,40}$/.test(params.get('error') ?? '')) return page
    return
  }
  if (page === 'team') {
    return params.size === 1 && ['general', 'overrides', 'phoneNumbers'].includes(params.get('tab') ?? '')
      ? page : undefined
  }
  if (page === 'computers' || page === 'personalComputers') {
    const review = params.has('accessChange') || params.has('promotion')
    if (review && (params.has('create') || (params.has('accessChange') && params.has('promotion')))) return
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (paginationField(key, value)) continue
      if ((key === 'accessChange' || key === 'promotion') && NATIVE_UUID_RE.test(value)) continue
      if (key === 'create' && ['1', 'private', 'team', 'project', 'organization'].includes(value)) continue
      if (key === 'scopeProjectId' && params.has('create') && NATIVE_UUID_RE.test(value)) continue
      return
    }
    return page
  }
  if (page === 'computer') {
    const tab = params.get('tab')
    const imports = ['retainedImport', 'retainedEnrollment', 'retainedGrant'].some(key => params.has(key))
    const execution = params.has('executionKeys') || params.has('executionEnrollment')
    if (imports && (execution || (params.has('retainedEnrollment') && params.has('retainedGrant')))) return
    if ((imports || execution) && (tab !== 'sessions' || !['all', 't3'].includes(params.get('source') ?? 'all'))) return
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tab' && ['overview', 'agents', 'people', 'sessions', 'activity', 'sync'].includes(value)) continue
      if (key === 'source' && ['all', 't3', 'codex', 'claude'].includes(value)) continue
      if ((key === 'executionKeys' || key === 'retainedImport') && value === '1') continue
      if (key === 'executionEnrollment' && /^[a-f0-9]{64}$/.test(value)) continue
      if ((key === 'retainedEnrollment' || key === 'retainedGrant') && NATIVE_UUID_RE.test(value)) continue
      return
    }
    return page
  }
  if (page === 'appearance') {
    return params.size === 1 && ['colours', 'sections', 'styles', 'portraits'].includes(params.get('tab') ?? '')
      ? page : undefined
  }
  if (page === 'accessRules') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1 || !paginationField(key, value)) return
    }
    return page
  }
  if (page === 'app') {
    if (params.has('proposal') && !params.has('connection')) return
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tab' && ['about', 'connect', 'accounts', 'agents', 'manage'].includes(value)) continue
      if (key === 'connect' && value === 'true') continue
      if (path === '/admin/apps/xero' && (key === 'connection' || key === 'proposal') && NATIVE_UUID_RE.test(value)) continue
      return
    }
    return page
  }
  if (page === 'security') {
    const tab = params.get('tab') ?? 'keys'
    if (!['keys', 'programs', 'devices', 'sso', 'audit', 'document-sharing'].includes(tab)) return
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tab') continue
      if (tab === 'keys' && key === 'status' && ['active', 'revoked'].includes(value)) continue
      if (tab !== 'audit') return
      if (key === 'outcome' && ['all', 'success', 'denied', 'error'].includes(value)) continue
      if (['from', 'to'].includes(key) && /^\d{4}-\d{2}-\d{2}$/.test(value)) continue
      if (['actor', 'action', 'team', 'project'].includes(key) && /^[\w.:-]{1,256}$/.test(value)) continue
      if (paginationField(key, value) || key === 'trail' && value.length <= 8192) continue
      return
    }
    return page
  }
  if (page === 'organisation') {
    return params.size === 1 && ['profile', 'appearance'].includes(params.get('tab') ?? '') ? page : undefined
  }
  if (page === 'billing') {
    if (params.size !== 1) return
    if (['unset', 'created'].includes(params.get('billing_region') ?? '')) return page
    if (['checkout_complete', 'checkout_cancelled'].includes(params.get('uoa_billing') ?? '')) return page
    return
  }
  if (page === 'people') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tab' && ['active', 'pending', 'organisation', 'guests', 'automatic'].includes(value)) continue
      if (key === 'status' && ['active', 'deactivated'].includes(value)) continue
      if (key === 'invite' && value === '1') continue
      if (key === 'automaticMembershipRule' && NATIVE_UUID_RE.test(value)) continue
      if (paginationField(key, value)) continue
      return
    }
    return page
  }
  if (page === 'trigger') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'scope' && value === path.split('/').at(-1)) continue
      if (key === 'trail' && value.length <= 8192) continue
      if (!paginationField(key, value)) return
    }
    return page
  }
  if (page === 'automations') return automationParams(params) ? page : undefined
  if (page === 'finance') return financeParams(params) ? page : undefined
  if (page === 'newAgent') {
    if (params.size === 1 && ['create', 'configure'].includes(params.get('mode') ?? '')) return page
    return
  }
  if (page === 'newWorkflow') {
    if (params.get('schema') !== '2') return
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'schema' || key === 'view' && (value === 'team' || value === 'ticket')) continue
      if ((key === 'ticket' || key === 'run') && NATIVE_UUID_RE.test(value)) continue
      return
    }
    return page
  }
  if (page === 'agent') return agentParams(params) ? page : undefined
  if (page === 'apps') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tier' && (value === 'integrations' || value === 'all')) continue
      if (key === 'filter' && (value === 'all' || value === 'installed')) continue
      return
    }
    return page
  }
  if (page === 'agentPublish') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'item' && NATIVE_UUID_RE.test(value)) continue
      if (key === 'show' && (value === 'prepared' || value === 'changes')) continue
      return
    }
    return page
  }
  if (page === 'agentMailbox') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1 || !value) return
      if (key === 'mailboxFilter' && ['inbox', 'sent', 'quarantine', 'spam'].includes(value)) continue
      if ((key === 'conversation' || key === 'message') && NATIVE_UUID_RE.test(value)) continue
      if (key === 'q' || key === 'cursor' || key === 'trail' || key === 'direction') continue
      if ((key === 'limit' || key === 'page') && /^\d{1,9}$/.test(value)) continue
      return
    }
    return params.has('message') && !params.has('conversation') ? undefined : page
  }
  if (page === 'agentTodo' || page === 'agentTodoTemplate') {
    return params.size === 1 && params.get('tab') === 'todos' ? page : undefined
  }
  if (page === 'supervisedConversations') {
    return params.size === 1 && NATIVE_UUID_RE.test(params.get('conversation') ?? '') ? page : undefined
  }
  if (page === 'template') {
    return params.size === 1 && ['team', 'listing', 'after', 'check', 'changes'].includes(params.get('tab') ?? '')
      ? page : undefined
  }
  if (page === 'telemetry') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'by' && ['model', 'provider', 'channel', 'run'].includes(value)) continue
      if (key === 'connectorBy' && ['type', 'agent', 'channel', 'connector', 'operation'].includes(value)) continue
      return
    }
    return page
  }
  if (page === 'computerSessions' || page === 'computerSession') {
    if (page === 'computerSession' && params.size === 1 && params.get('source') === 't3') {
      return NATIVE_UUID_RE.test(path.split('/').at(-1) ?? '') ? page : undefined
    }
    if (page === 'computerSessions') {
      for (const [key, value] of params) {
        if (params.getAll(key).length !== 1) return
        if (key === 'source' && ['all', 't3', 'codex', 'claude'].includes(value)) continue
        if (key.startsWith('retainedComputers') && skillPagination(key.slice('retainedComputers'.length), value)) continue
        return
      }
      return page
    }
    const sources = ['codex', 'claude', 'terminal', 'local-t3']
    return params.size === 1 && sources.includes(params.get('source') ?? '') ? page : undefined
  }
  if (page === 'toolFeedback' || page === 'feedbackReport') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'query' && value.length <= 500) continue
      if (key === 'tool' && value.length <= 100) continue
      if (key === 'status' && ['all', 'pending', 'indexed', 'failed'].includes(value)) continue
      if (key === 'sort' && ['newest', 'oldest', 'similarity'].includes(value)) continue
      if (key === 'similarTo' && NATIVE_UUID_RE.test(value)) continue
      if (key === 'minimumSimilarity' && value.trim() && Number(value) >= 0 && Number(value) <= 1) continue
      if (key === 'page' && /^[1-9]\d{0,8}$/.test(value)) continue
      if (key === 'limit' && /^[1-9]\d{0,2}$/.test(value) && Number(value) <= 100) continue
      return
    }
    return page
  }
  if (page === 'agentStore') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'view' && ['browse', 'yours'].includes(value)) continue
      if (key === 'audience' && ['all', 'global', 'team', 'organization'].includes(value)) continue
      if (key === 'forChannel' && NATIVE_UUID_RE.test(value)) continue
      if (key === 'install' && slugPattern.test(value)) continue
      return
    }
    return params.get('view') === 'yours' && params.has('install') ? undefined : page
  }
  if (page === 'storeSubmission' || page === 'storeListing') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (page === 'storeListing') {
        if (key === 'tab' && ['versions', 'manage'].includes(value)) continue
        if (key === 'install' && value === path.split('/').at(-1)) continue
        if (key === 'add' && value === 'true') continue
      }
      if (key === 'tab' && ['about', 'inside', 'checks'].includes(value)) continue
      if (key === 'item' && NATIVE_UUID_RE.test(value)) continue
      if (key === 'group'
        && ['instructions', 'learned', 'documents', 'checklists', 'schedules'].includes(value)) continue
      return
    }
    return params.has('group') && params.has('item') ? undefined : page
  }
  if (page === 'storeReview' || page === 'safeguarding') {
    const status = params.get('status')
    return params.size === 1 && (status === (page === 'safeguarding' ? 'open' : 'waiting') || status === 'decided') ? page : undefined
  }
  if (page === 'billingCycles' || page === 'billingInvoices') {
    const mode = params.get('billing_mode')
    return params.size === 1 && (mode === 'live' || mode === 'sandbox') ? page : undefined
  }
  for (const [key, value] of params) {
    if (page !== 'agents' || !value || params.getAll(key).length !== 1
      || !['scope', 'limit', 'cursor', 'page', 'direction', 'trail'].includes(key)) return
    if ((key === 'page' || key === 'limit') && !/^\d{1,9}$/.test(value)) return
    if (key === 'scope' && !['mine', 'shared', 'built-in'].includes(value)) return
  }
  return page
}

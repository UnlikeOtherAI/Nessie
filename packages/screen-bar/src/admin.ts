import { NATIVE_UUID_RE } from './chat-location'

/** Only addresses with an installed native presenter and a matching data source.
 * The Admin menu itself uses MenuColumn. Client tools use the Clients registry.
 * Older binaries never claim a page added in a later version of this list. */
export const NATIVE_ADMIN_PAGES = {
  agents: '/admin/agents',
  agentStore: '/admin/agent-store',
  siteAgents: '/admin/site-agents',
  newSiteAgent: '/admin/site-agents/new',
  siteAgent: '/admin/site-agents/:installationId',
  overview: '/admin/overview',
  teams: '/admin/teams',
  enterprise: '/admin/enterprise',
  billingCycles: '/admin/billing/cycles',
  billingInvoices: '/admin/billing/invoices',
  program: '/admin/security/programs/:credentialId',
  statuses: '/admin/personal/status',
  status: '/admin/personal/status/:statusId',
  personalProgram: '/admin/personal/security/programs/:credentialId',
  auditEntry: '/admin/security/audit/:entryId',
  storeSubmission: '/admin/advanced/agent-store-review/:versionId',
  storeReview: '/admin/advanced/agent-store-review',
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
    return pattern.length === parts.length && pattern.every((part, index) =>
      part.startsWith(':') ? NATIVE_UUID_RE.test(parts[index] ?? '') : parts[index] === part)
  })
  if (!page || !query) return page
  const params = new URLSearchParams(query)
  if (page === 'agentStore') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'view' && ['browse', 'yours'].includes(value)) continue
      if (key === 'audience' && ['all', 'global', 'team', 'organization'].includes(value)) continue
      if (key === 'forChannel' && NATIVE_UUID_RE.test(value)) continue
      if (key === 'install' && /^[a-z0-9][a-z0-9_-]{0,199}$/i.test(value)) continue
      return
    }
    return params.get('view') === 'yours' && params.has('install') ? undefined : page
  }
  if (page === 'storeSubmission') {
    for (const [key, value] of params) {
      if (params.getAll(key).length !== 1) return
      if (key === 'tab' && ['about', 'inside', 'checks'].includes(value)) continue
      if (key === 'item' && NATIVE_UUID_RE.test(value)) continue
      if (key === 'group'
        && ['instructions', 'learned', 'documents', 'checklists', 'schedules'].includes(value)) continue
      return
    }
    return params.has('group') && params.has('item') ? undefined : page
  }
  if (page === 'storeReview') {
    const status = params.get('status')
    return params.size === 1 && (status === 'waiting' || status === 'decided') ? page : undefined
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

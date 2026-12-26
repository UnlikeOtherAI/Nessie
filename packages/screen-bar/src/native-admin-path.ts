import { NATIVE_UUID_RE } from './chat-location'

export const slugPattern = /^[a-z0-9][a-z0-9_-]{0,199}$/i

export function segmentMatches(pattern: string, value = ''): boolean {
  if (pattern === ':sessionId') {
    try {
      const id = decodeURIComponent(value)
      return id.length > 0 && id.length <= 512 && !['.', '..'].includes(id) && !/[/\\?#\u0000-\u001f\u007f]/.test(id)
    } catch { return false }
  }
  if (pattern === ':key' || pattern === ':memberId') {
    const key = pattern === ':key'
    return value.length >= (key ? 2 : 1) && value.length <= (key ? 40 : 30)
      && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value)
  }
  if (pattern === ':slug') return slugPattern.test(value)
  if (pattern === ':accountId') {
    const id = /^(?:comms|mailbox|app|tickets|ai-plan|browser)(?::|%3[aA])(.+)$/.exec(value)?.[1]
    return !!id && NATIVE_UUID_RE.test(id)
  }
  if (pattern === ':communicationId') {
    const id = /^(?:delegation|mailbox)(?::|%3[aA])(.+)$/.exec(value)?.[1]
    return !!id && NATIVE_UUID_RE.test(id)
  }
  return pattern.startsWith(':') ? NATIVE_UUID_RE.test(value) : value === pattern
}

export function paginationField(field: string, value: string) {
  if (field === 'cursor' && value && value.length <= 2048 && !/[\u0000-\u001f\u007f]/.test(value)) return true
  if (field === 'direction' && ['forward', 'backward'].includes(value)) return true
  if (field === 'page' && /^\d{1,9}$/.test(value)) return true
  if (field === 'limit' && /^[1-9]\d{0,2}$/.test(value)) return true
  return false
}

export function skillPagination(key: string, value: string) {
  return paginationField(key, value) || ((key === 'scope' || key === 'trail') && value.length <= 8192)
}

export function automationParams(params: URLSearchParams) {
  const tab = params.get('tab') ?? 'triggers'
  if (!['triggers', 'workflows', 'batch-jobs'].includes(tab)) return false
  for (const [key, value] of params) {
    if (params.getAll(key).length !== 1) return false
    if (key === 'tab') continue
    if (key === 'search' && tab !== 'batch-jobs' && value.length <= 512) continue
    if (tab === 'triggers') {
      if (['agent', 'project', 'trigger', 'documentSpace', 'documentPage'].includes(key)
        && NATIVE_UUID_RE.test(value)) continue
      if (key === 'status' && ['all', 'active', 'paused', 'error', 'done'].includes(value)) continue
      if (key === 'type' && ['all', 'manual', 'scheduled', 'interval', 'webhook', 'event',
        'ticket_changed', 'document_changed'].includes(value)) continue
      // An agent's own page sends a person here to add a trigger by hand.
      if (key === 'new' && value === '1') continue
    }
    if (tab === 'workflows') {
      if (['template', 'installation', 'run'].includes(key) && NATIVE_UUID_RE.test(value)) continue
      if (key === 'failedRuns' && value === '1') continue
    }
    // Tab changes retain their sibling lists' cursors and page sizes.
    const prefix = ['templates-', 'installations-', 'runs-', 'failed-runs-'].find(part => key.startsWith(part))
    const field = prefix ? key.slice(prefix.length) : key
    if (paginationField(field, value)) continue
    if ((field === 'scope' || field === 'trail') && value.length <= 8192) continue
    return false
  }
  return true
}

export function agentParams(params: URLSearchParams) {
  for (const [key, value] of params) {
    if (params.getAll(key).length !== 1 || /[\u0000-\u001f\u007f]/.test(value)) return false
    if (key === 'tab' && ['about', 'skills', 'todos', 'sub-agents', 'schedule', 'advanced', 'documents',
      'memories', 'access', 'activity', 'instructions', 'settings'].includes(value)) continue
    if (key === 'assistant' && ['help', 'chat', 'page'].includes(value)) continue
    if (key === 'memoryScope' && ['personal', 'shared'].includes(value)) continue
    if (key === 'view' && ['tree', 'columns', 'list'].includes(value)) continue
    if (['job', 'skill', 'skillCategory', 'folder'].includes(key) && NATIVE_UUID_RE.test(value)) continue
    if (key === 'skillQuery' && value.length <= 512) continue
    if (key === 'skillPath' && value.length <= 1024 && !/[\\?#]/.test(value)
      && value.split('/').every(part => part && part !== '.' && part !== '..')) continue
    const prefix = ['skills', 'agentMessages-', 'learned-', 'procedures-', 'saved-', 'done-']
      .find(part => key.startsWith(part))
    if (!skillPagination(prefix ? key.slice(prefix.length) : key, value)) return false
  }
  return !params.has('skillPath') || params.has('skill')
}

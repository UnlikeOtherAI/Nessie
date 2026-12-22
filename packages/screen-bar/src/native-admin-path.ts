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

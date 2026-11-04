import { ApiClientError } from '@nessie/client-core'
import type { AgentMemoryItem, AgentMemorySource } from '@nessie/schemas'

type Translate = (key: string, options?: Record<string, unknown>) => string

export const memoryStateLabel = (memory: Pick<AgentMemoryItem, 'learning' | 'state'>, t: Translate): string => {
  if (memory.learning) {
    if (memory.state === 'candidate' || memory.state === 'provisional') return t('memories.learningStates.candidate')
    if (memory.state === 'active') return t('memories.reliable')
    if (memory.state === 'suspended') return t('memories.learningStates.suspended')
  }
  return t(`memories.states.${memory.state}`)
}

/** Where a memory was learned, in words; the server already checked the reader may open it. */
export const memorySourceLabel = (source: AgentMemorySource, t: Translate): string => {
  switch (source.kind) {
    case 'channel':
      return source.label ? t('memories.sources.channel', { name: source.label }) : t('memories.sources.conversation')
    case 'project':
      return source.label ? t('memories.sources.project', { name: source.label }) : t('memories.sources.someProject')
    case 'team':
      return source.label ? t('memories.sources.team', { name: source.label }) : t('memories.sources.yourTeam')
    case 'organization':
      return t('memories.sources.organization')
    case 'personal':
      return t('memories.sources.personal')
    case 'document':
      return t('memories.sources.document')
    case 'other':
      return source.label ?? t('memories.sources.document')
  }
}

const KNOWN_ERRORS = new Set([
  'MEMORY_NOT_CONFIGURED', 'MEMORY_IDENTITY_REQUIRED', 'MEMORY_DELEGATION_MISSING', 'MEMORY_REFUSED',
  'MEMORY_UNAVAILABLE', 'MEMORY_NOT_FOUND', 'MEMORY_WRITE_DENIED', 'MEMORY_UNCHANGED',
])

/** What went wrong, from the server's stable code; a failed read is never shown as "nothing kept". */
export const memoryErrorText = (error: unknown, t: Translate): string => {
  const code = error instanceof ApiClientError ? error.code : undefined
  if (code === 'AGENT_MEMORY_SWITCH_DENIED' && error instanceof Error) return error.message
  return code && KNOWN_ERRORS.has(code) ? t(`memories.errors.${code}`) : t('memories.errors.generic')
}

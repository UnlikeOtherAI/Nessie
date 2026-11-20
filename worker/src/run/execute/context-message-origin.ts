import type { ContextBlock, ContextManifest } from '@deep/agent'
import type { ProviderMessage } from '@nessie/runtime'
import { memoryOfGroup } from './context-memory-blocks.js'
import { coverProviderInputComponent, providerInputOriginOf,
  type ProviderInputSourceAdapter } from './provenanced-provider-input.js'

// Product metadata on the durable block, outside the wire messages and their hash.
type AdmittedGroup = ContextBlock & { originAdapters?: ProviderInputSourceAdapter[] }

const legacyOrigin = (block: ContextBlock): ProviderInputSourceAdapter => {
  if (block.trust === 'platform') return 'prompt_system'
  if (memoryOfGroup(block.id)) return 'memory'
  return 'managed_view'
}

export const projectContextGroup = (block: AdmittedGroup): ProviderMessage[] =>
  block.messages.map((message, index) => {
    // Older views still identify platform blocks and individual memories. Other
    // ambiguous user-role data stays evidence and cannot select a new request.
    const origin = block.originAdapters?.[index] ?? legacyOrigin(block)
    return coverProviderInputComponent(structuredClone(message), 'managed_view', undefined, origin)
  })

export const projectProviderView = (manifest: ContextManifest): ProviderMessage[] =>
  manifest.blocks.filter(block => block.retention !== 'archived').flatMap(projectContextGroup)

export const withContextOrigins = (
  block: ContextBlock, group: ProviderMessage[], requestIndex: number,
): AdmittedGroup => ({
  ...block,
  originAdapters: group.map((message, index) => {
    const origin = providerInputOriginOf(message)
    if (!origin) throw new Error('Missing origin for an admitted message')
    // Mail historically used the conversation adapter on a system turn.
    if (origin === 'conversation' && (message.role === 'system' || message.role === 'user' && index !== requestIndex)) {
      return 'conversation_update'
    }
    return origin
  }),
})

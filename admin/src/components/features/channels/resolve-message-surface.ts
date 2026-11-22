import { createChatSurface, readChatComponents } from '@nessie/schemas'
import { readVoiceCallRecord } from './VoiceCallMessage'

/** Only pre-catalog messages synthesize a surface. Explicit unsupported surfaces fall back to text and files. */
export function resolveMessageSurface(id: string, threadId: string, metadata: unknown, chatSurface: unknown, role?: string) {
  const wire = chatSurface === undefined ? createChatSurface(id, metadata, threadId, role) : chatSurface
  const components = wire ? readChatComponents(wire, id, threadId) : undefined
  return { components, voiceCall: components?.includes('VoiceCall') ? readVoiceCallRecord(metadata) : null }
}

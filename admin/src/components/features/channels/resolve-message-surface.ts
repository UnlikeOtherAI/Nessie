import { resolveMessageChatComponentPlan, readVoiceCallRecord } from '@nessie/schemas'

/** Only pre-catalog messages synthesize a surface. Explicit unsupported surfaces fall back to text and files. */
export function resolveMessageSurface(
  id: string, threadId: string, metadata: unknown, chatSurface: unknown, role?: string,
) {
  const plan = resolveMessageChatComponentPlan(chatSurface, id, threadId, metadata, role)
  return { ...plan, voiceCall: plan.components?.includes('VoiceCall') ? readVoiceCallRecord(metadata) : null }
}

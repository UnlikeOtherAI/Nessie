/** Storage provenance describes evidence; a captured request is not a completed task. */
export const memoryRecordKind = (metadata: unknown): 'user_message' | 'summary' | 'episode' | 'saved_memory' | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const value = metadata as Record<string, unknown>
  switch (value.memory_origin) {
    case 'personal_assistant_dm':
    case 'user_authored_team_message': return 'user_message'
    case 'user_conversation_summary': return 'summary'
    case 'agent_memory_save': return 'saved_memory'
    case 'post_run_consolidation': return value.kind === 'experience' ? 'episode' : null
    default: return null
  }
}

/** Keep the current prompt in its request slot; deliberate exact-id reads remain available. */
export const isCurrentRequestCopy = (metadata: unknown, messageId: string | null | undefined): boolean =>
  Boolean(messageId && memoryRecordKind(metadata) === 'user_message'
    && (metadata as Record<string, unknown>).source_message_id === messageId)

/** Presentation only: legacy episodes and captured requests are never outcome receipts. */
export const memoryEvidenceBody = (memory: { content: string; metadata?: unknown }): string => {
  const kind = memoryRecordKind(memory.metadata)
  const prefix = kind === 'episode'
    ? 'Run episode (unverified agent report, not proof of task success): '
    : kind === 'user_message' ? 'User message (statement/request, not verified completion): '
      : kind === 'summary' ? 'Derived conversation summary (check the original for exact wording and qualifiers): ' : ''
  return prefix + memory.content.trim()
}

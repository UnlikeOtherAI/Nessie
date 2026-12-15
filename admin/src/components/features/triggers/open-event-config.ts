/** The open event form used by personal assistants and advanced agent triggers. */
export const toEventNamesValue = (config: Record<string, unknown>): string => Array.isArray(config.events)
  ? config.events.filter((value): value is string => typeof value === 'string' && value.trim().length > 0).join('\n')
  : ''

export const toEventFilterValue = (config: Record<string, unknown>): string =>
  config.filter && typeof config.filter === 'object' && !Array.isArray(config.filter)
    ? JSON.stringify(config.filter, null, 2) : ''

export const buildOpenEventConfig = (form: {
  eventNames: string
  eventFilter: string
  prompt?: string
  targetKind: 'agent' | 'workflow'
}): { config: Record<string, unknown> } | { error: string } => {
  const events = form.eventNames.split('\n').map((value) => value.trim()).filter(Boolean)
  if (events.length === 0) return { error: 'Add at least one event name under Advanced.' }
  let filter: Record<string, unknown> | undefined
  if (form.eventFilter.trim()) {
    try {
      const parsed = JSON.parse(form.eventFilter) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { error: 'The event filter under Advanced must be a JSON object.' }
      }
      filter = parsed as Record<string, unknown>
    } catch {
      return { error: 'The event filter under Advanced must be valid JSON.' }
    }
  }
  // The server merges config patches, so an explicit empty value clears saved instructions.
  const instructions = form.targetKind === 'agent' ? { prompt: form.prompt?.trim() ?? '' } : {}
  return { config: { events, ...(filter ? { filter } : {}), ...instructions } }
}

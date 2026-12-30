/**
 * What T3's feed code imports from its schema packages and its translation library, cut down to the few functions it
 * calls. `extract.mjs` puts this file in place of those imports, so the extracted module carries neither.
 */
type Words = { readonly source: unknown; readonly context?: string; readonly values: Record<string, unknown> }
type Part = { readonly parts: ReadonlyArray<unknown> }

/** The one value inside `${{ name: value }}`. */
const placeholder = (value: unknown, values: Record<string, unknown>): unknown => {
  if (value && typeof value === 'object' && 'parts' in value) return (value as Part).parts
  if (value && typeof value === 'object' && 'choice' in value) {
    const { choice, given } = value as { choice: unknown; given: Record<string, unknown> }
    Object.assign(values, given)
    return choice
  }
  if (value && typeof value === 'object') {
    const [name, given] = Object.entries(value)[0] ?? ['value', '']
    values[name] = given
    return [name]
  }
  return String(value)
}

const source = (strings: TemplateStringsArray, given: unknown[], values: Record<string, unknown>): unknown => {
  const parts: unknown[] = []
  strings.forEach((text, index) => {
    if (text) parts.push(text)
    if (index < given.length) parts.push(placeholder(given[index], values))
  })
  return parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : parts
}

const tag = (context?: string) => (strings: TemplateStringsArray, ...given: unknown[]): Words => {
  const values: Record<string, unknown> = {}
  return { source: source(strings, given, values), ...(context ? { context } : {}), values }
}

/** `msg("text")`, `` msg`text ${{ name }}` `` and `` msg({ context })`text` `` all name one message. */
export const msg = (first: unknown, ...given: unknown[]): unknown => {
  if (Array.isArray(first) && 'raw' in first) return tag()(first as unknown as TemplateStringsArray, ...given)
  if (typeof first === 'string') return { source: first, values: {} }
  return tag((first as { context?: string }).context)
}
export const part = (strings: TemplateStringsArray, ...given: unknown[]): unknown => {
  const values: Record<string, unknown> = {}
  const parts = source(strings, given, values)
  return { parts: Array.isArray(parts) ? parts : [parts], given: values }
}
const choose = (kind: 'plural' | 'select') => (value: Record<string, unknown>, options: Record<string, unknown>) => {
  const [name, count] = Object.entries(value)[0] ?? ['count', 0]
  const given: Record<string, unknown> = { [name]: count }
  const choices: Record<string, unknown> = {}
  for (const [key, option] of Object.entries(options)) {
    if (option && typeof option === 'object' && 'parts' in option) {
      Object.assign(given, (option as { given?: Record<string, unknown> }).given)
      const { parts } = option as Part
      choices[key] = parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : parts
    } else choices[key] = String(option)
  }
  return { choice: [name, kind, choices], given }
}
export const plural = choose('plural')
export const select = choose('select')

/** Fills one message in. `words` is a translated source in the same shape, or the English one. */
export const fill = (message: unknown, words?: unknown, locale = 'en'): string => {
  if (typeof message === 'string') return message
  const { source: english, values } = message as Words
  const draw = (node: unknown): string => {
    if (typeof node === 'string') return node
    if (!Array.isArray(node)) return ''
    if (node.length === 1 && typeof node[0] === 'string' && node[0] in values) return shown(values[node[0]], locale)
    if (node.length === 3 && (node[1] === 'plural' || node[1] === 'select')) {
      const choices = node[2] as Record<string, unknown>
      const value = values[node[0] as string]
      const key = node[1] === 'plural' ? pluralKey(Number(value), locale) : String(value)
      return drawAll(choices[`=${String(value)}`] ?? choices[key] ?? choices['other'] ?? '')
    }
    return drawAll(node)
  }
  const drawAll = (nodes: unknown): string => (Array.isArray(nodes) ? nodes.map(draw).join('') : draw(nodes))
  const top = words ?? english
  return typeof top === 'string' ? top : drawAll(top)
}
/** The phone's JavaScript has no `Intl.PluralRules`; these are the rules of the languages Nessie speaks. */
const pluralKey = (count: number, locale: string): string => {
  if (locale.startsWith('fr')) return count >= 0 && count < 2 ? 'one' : 'other'
  if (locale.startsWith('cs') && Number.isInteger(count) && count >= 2 && count <= 4) return 'few'
  return count === 1 ? 'one' : 'other'
}
const shown = (value: unknown, locale: string): string =>
  typeof value === 'number' ? new Intl.NumberFormat(locale).format(value) : String(value ?? '')
export const mSource = (message: unknown): string => fill(message)

/* Schema packages: ids are plain strings and dates stay the ISO text that arrived. */
const plain = { make: <T>(value: T): T => value, makeUnsafe: <T>(value: T): T => value }
export const RunId = plain
export const ThreadId = { ...plain }
export const EnvironmentId = { ...plain }
export const MessageId = plain
export const TurnItemId = plain
export const ProviderInstanceId = plain
export const SourceControlProviderKind = plain
export const ProviderDriverKind = plain
export const ScheduledTaskId = plain
export const defaultInstanceIdForDriver = (driver: string): string => driver
export const formatIso = (value: unknown): string => String(value)
export const makeUnsafe = <T>(value: T): T => value
export const isLessThan = (left: unknown, right: unknown): boolean => toEpochMillis(left) < toEpochMillis(right)
/** Only the two TrimmedNonEmptyString ids in a T3 link are decoded. Other schemas stay on the computer. */
type Decoded = { _tag: 'None' } | { _tag: 'Some'; value: string }
export const decodeUnknownOption = (schema: unknown) => (value: unknown): Decoded =>
  (schema === ThreadId || schema === EnvironmentId) && typeof value === 'string' && value && value === value.trim()
    ? { _tag: 'Some', value } : { _tag: 'None' }
export const getOrNull = (option: Decoded): string | null => option._tag === 'Some' ? option.value : null
export const isNone = (option: { _tag: string }): boolean => option._tag === 'None'
export const toEpochMillis = (value: unknown): number => Date.parse(String(value))
export const isObject = (value: unknown): boolean =>
  (typeof value === 'object' && value !== null && !Array.isArray(value))

const TOOL_ITEMS = ['command_execution', 'file_change', 'mcp_tool_call', 'dynamic_tool_call', 'collab_agent_tool_call',
  'web_search', 'image_view']
export const isToolLifecycleItemType = (value: string): boolean => TOOL_ITEMS.includes(value)
export const isOrchestrationV2WorkActive = (status: string): boolean =>
  status === 'pending' || status === 'running' || status === 'waiting'
export const orchestrationV2SubagentDisplayStatus = (agent: { status: string; parked?: boolean }): string =>
  agent.status === 'idle' && agent.parked === true ? 'waiting' : agent.status
type Compaction = {
  role: string; text: string; attachments?: readonly unknown[]; idleCompaction?: string
  createdBy?: string; creationSource?: string
}
export const isCompactionCommandMessage = (message: Compaction): boolean =>
  message.role === 'user' && message.text.trim().toLowerCase() === '/compact' && !message.attachments?.length
export const idleCompactionOf = (message: Compaction): string | undefined => {
  if (!isCompactionCommandMessage(message)) return undefined
  if (message.idleCompaction !== undefined) return message.idleCompaction
  return message.createdBy === 'agent' && message.creationSource === 'server' ? 'beforeCacheExpires' : undefined
}
export const isProviderSendTurnSupportedImageMimeType = (type: string): boolean =>
  ['image/gif', 'image/jpeg', 'image/png', 'image/webp'].includes(type.toLowerCase())

/* The model picker: who may run here. The computer already leaves out what its policy and settings refuse. */
export const isProviderDriverKind = (value: unknown): boolean => typeof value === 'string' && value.length > 0
export const isManagedDriverAllowed = (
  policy: { limits?: { providers?: { allowedDrivers?: readonly string[] } } } | undefined, driver: string,
): boolean => policy?.limits?.providers?.allowedDrivers?.includes(driver) ?? true
type EnabledSettings = {
  projectSettingsOverrides?: Record<string, { providerInstances?: Record<string, { enabled?: boolean }> }>
}
export const resolveReportedProviderEnabled = (
  settings: EnabledSettings, projectId: string | null, provider: { instanceId: string; enabled: boolean },
): boolean => (projectId === null ? undefined
  : settings.projectSettingsOverrides?.[projectId]?.providerInstances?.[provider.instanceId]?.enabled)
  ?? provider.enabled
/** The message a move starts a thread with; it is drawn as a divider. */
export const isThreadMoveMessage = (message: { id: string; linkedSender?: unknown }): boolean =>
  message.linkedSender !== undefined && /^thread:import:[0-9a-f]+:continue$/.test(message.id)

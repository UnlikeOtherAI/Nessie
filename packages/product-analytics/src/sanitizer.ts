/**
 * Structural allowlist & defense-in-depth runtime sanitizer for Mixpanel product analytics.
 *
 * Guarantees that prompts, messages, conversations, memory contents, tool inputs/outputs,
 * documents, file paths, repository/URL values, emails, names, tenant/org/team identifiers,
 * IP addresses, and credentials can never pass into an outbound Mixpanel payload.
 */

export type PropertyRule =
  | { readonly type: 'enum'; readonly values: readonly string[] }
  | { readonly type: 'boolean' }
  | { readonly type: 'integer'; readonly min: number; readonly max: number }
  | { readonly type: 'slug'; readonly maxLength?: number }

export type EventPropertySchema = Readonly<Record<string, PropertyRule>>
export type EventCatalog = Readonly<Record<string, EventPropertySchema>>
export type AllowedPrimitive = string | number | boolean

export type InferPropertyType<R extends PropertyRule> =
  R extends { readonly type: 'enum'; readonly values: readonly (infer V)[] }
    ? V
    : R extends { readonly type: 'boolean' }
      ? boolean
      : R extends { readonly type: 'integer' }
        ? number
        : R extends { readonly type: 'slug' }
          ? string
          : never

export type InferEventProps<S extends EventPropertySchema> = {
  [K in keyof S]?: InferPropertyType<S[K]>
}

const MAX_SAFE_STRING_LENGTH = 64
const SAFE_SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i

/**
 * Sensitive key compounds matched as substrings on normalized (lowercase alphanumeric) keys.
 * Avoids short ambiguous substrings (like `uri` inside `security`); those use segment matching below.
 */
const DISALLOWED_KEY_SUBSTRINGS = [
  'token',
  'secret',
  'password',
  'passwd',
  'passphrase',
  'apikey',
  'cookie',
  'credential',
  'repository',
  'reponame',
  'filepath',
  'filename',
  'sourcecode',
  'finding',
  'vulnerability',
  'evidence',
  'email',
  'username',
  'fullname',
  'displayname',
  'userid',
  'distinctid',
  'insertid',
  'tenant',
  'hostname',
  'domainname',
  'orgname',
  'teamname',
  'channelname',
  'workspace',
  'conversation',
  'transcript',
  'toolinput',
  'tooloutput',
  'messagebody',
  'memorycontent',
] as const

/** Sensitive words matched against snake_case / camelCase / kebab-case segments. */
const DISALLOWED_KEY_SEGMENTS = new Set([
  'ip',
  'id',
  'uri',
  'url',
  'href',
  'path',
  'dir',
  'file',
  'repo',
  'source',
  'code',
  'snippet',
  'vuln',
  'cwe',
  'cve',
  'auth',
  'pwd',
  'dsn',
  'sha',
  'ref',
  'org',
  'team',
  'user',
  'commit',
  'branch',
  'diff',
  'prompt',
  'message',
  'memory',
  'content',
  'body',
  'subject',
  'payload',
  'input',
  'output',
  'text',
  'comment',
  'reply',
  'note',
  'sender',
  'recipient',
  'customer',
  'client',
  'contact',
  'phone',
  'mailbox',
  'address',
  'host',
  'domain',
  'query',
  'title',
  'description',
  'statement',
  'recommendation',
  'rationale',
  'slug',
])

const DISALLOWED_EXACT_KEYS = new Set([
  'name',
  'key',
  'hash',
  'time',
])

/** Patterns that indicate a URL, path, email, IP, vulnerability ID, secret, or code fragment. */
const SENSITIVE_VALUE_PATTERNS: readonly RegExp[] = [
  /[\r\n\t\0]/,
  /\b(?:https?|wss?|ftp|file|ssh|git|postgres(?:ql)?|mysql|mongodb|redis|data|javascript):/i,
  /\bgit@[a-z0-9.-]+:/i,
  /(?:^|[\s"'`])(?:\/|\\|[a-z]:\\|\.\.(?:\/|\\))/i,
  /[\\/]/,
  /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|c|cc|cpp|h|hpp|cs|swift|sh|bash|ps1)$/i,
  /\.(?:sql|env|pem|key|crt|p12|yaml|yml|toml|lock)$/i,
  /[^\s@]+@[^\s@]+\.[^\s@]+/,
  /-----BEGIN\s/i,
  /\bBearer\s+/i,
  /\b(?:sk|pk|rk)[-_][a-z0-9_-]{12,}/i,
  /\b(?:gh[pousr]|github_pat|glpat|xox[a-z]|uoa_(?:sec|key|tok)|dt|nessie_(?:sec|key|tok))[-_][a-z0-9._-]{8,}/i,
  /\bdt1\.[a-z0-9_-]{6,}\.[a-z0-9_-]{6,}/i,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[a-z0-9_-]{16,}/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\b[a-f0-9]{24,}\b/i,
  /\b(?:CWE-\d+|CVE-\d{4}-\d{4,}|GHSA-[a-z0-9-]{8,})\b/i,
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  /(?:[0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}/i,
  /[<>{};`$]/,
]

/** Returns true if a property key looks sensitive or reserved by Mixpanel. */
export function isDisallowedKey(key: string): boolean {
  if (!key || key.startsWith('$') || key.startsWith('mp_')) return true
  const plain = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!plain || DISALLOWED_EXACT_KEYS.has(plain)) return true
  for (const token of DISALLOWED_KEY_SUBSTRINGS) {
    if (plain.includes(token)) return true
  }
  const segments = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  for (const seg of segments) {
    if (DISALLOWED_KEY_SEGMENTS.has(seg)) return true
  }
  return false
}

/** Returns true if a string value looks like a URL, file path, email, secret, ID, or free text. */
export function isSensitiveValue(value: string): boolean {
  if (value.length === 0 || value.length > MAX_SAFE_STRING_LENGTH) return true
  if (value.trim() !== value) return true
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    if (pattern.test(value)) return true
  }
  return false
}

function validateValueAgainstRule(value: unknown, rule: PropertyRule): AllowedPrimitive | null {
  if (value === null || value === undefined) return null
  if (rule.type === 'boolean') {
    return typeof value === 'boolean' ? value : null
  }
  if (rule.type === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isFinite(value)) return null
    if (value < rule.min || value > rule.max) return null
    return value
  }
  if (typeof value !== 'string') return null
  if (isSensitiveValue(value)) return null
  if (rule.type === 'enum') {
    return rule.values.includes(value) ? value : null
  }
  const limit = Math.min(rule.maxLength ?? MAX_SAFE_STRING_LENGTH, MAX_SAFE_STRING_LENGTH)
  if (value.length > limit || !SAFE_SLUG_PATTERN.test(value)) return null
  return value
}

/**
 * Validates an event name against the allowlist catalog and returns only schema-valid,
 * non-sensitive flat primitive properties. Returns `null` if the event name is not allowlisted.
 */
export function sanitizeEventProperties(
  eventName: string,
  rawProps: Readonly<Record<string, unknown>> | undefined,
  catalog: EventCatalog,
  contextSchema: EventPropertySchema = {},
): Record<string, AllowedPrimitive> | null {
  if (!Object.prototype.hasOwnProperty.call(catalog, eventName)) {
    return null
  }
  const eventSchema = catalog[eventName]
  if (!eventSchema) return null

  const clean: Record<string, AllowedPrimitive> = {}
  if (!rawProps || typeof rawProps !== 'object') return clean

  for (const [key, value] of Object.entries(rawProps)) {
    if (isDisallowedKey(key)) continue
    const rule =
      (Object.prototype.hasOwnProperty.call(eventSchema, key) ? eventSchema[key] : undefined) ??
      (Object.prototype.hasOwnProperty.call(contextSchema, key) ? contextSchema[key] : undefined)
    if (!rule) continue
    const validated = validateValueAgainstRule(value, rule)
    if (validated !== null) {
      clean[key] = validated
    }
  }
  return clean
}

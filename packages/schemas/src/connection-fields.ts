import { z } from 'zod'

/**
 * Connection fields: what a catalogue app needs from a person besides its
 * credential, when the service lives at the customer's own address — a
 * Freshdesk or Zendesk subdomain, an Odoo server, a ServiceNow instance
 * (docs/standards/api-apps.md → "Connection fields"). An app's fields are
 * declared in reviewed code (an API app definition, or Odoo's provider) or by
 * a signed owned-catalogue remote whose address is a template
 * (`remote-address.ts`), never in a request.
 *
 * Each field has a kind from a closed vocabulary. The kind decides what a
 * value may look like before the field's own pattern is applied, where in an
 * address it may stand, and which label and help text the admin shows: the
 * words come from the admin's translations by kind, so no definition carries
 * English text for a person.
 *
 * The server validates every value, builds the addresses, checks them with
 * the shared URL guard, and seals the values with the credential, so one
 * person's credential is never sent to another person's destination.
 */

export const CONNECTION_FIELD_KINDS = [
  'subdomain', 'host', 'store_domain', 'server_url', 'account_email', 'database', 'username', 'company_id',
  'mcp_url', 'server_name', 'database_name', 'schema_name', 'account_id', 'phone_number_id', 'manager_account_id',
] as const
export const ConnectionFieldKindSchema = z.enum(CONNECTION_FIELD_KINDS)
export type ConnectionFieldKind = z.infer<typeof ConnectionFieldKindSchema>

/**
 * Where a kind may stand: the first host label, the whole host, the whole
 * origin, the whole address or one whole segment of the literal path of an
 * address template; the value of a request header the definition names; or
 * nowhere.
 */
type AddressPosition = 'label' | 'host' | 'origin' | 'url' | 'segment' | 'header' | null

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const HOSTNAME = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`)

/** An HTTPS origin (a port is allowed) with no credentials, path, query or fragment, written as its origin. */
const httpsOrigin = (value: string): string | null => {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/'
      || url.search || url.hash || value.includes('\\')) return null
    return url.origin
  } catch { return null }
}

/** A whole HTTPS address with a path (a port is allowed), without credentials, query or fragment. */
const httpsAddress = (value: string): string | null => {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
      || value.includes('\\') || value.includes('?') || value.includes('#')) return null
    return `${url.origin}${url.pathname}`
  } catch { return null }
}

/** One path segment as written: never `.`, `..`, a slash, an escape or a query. */
const segmentName = (value: string): string | null => /^[A-Za-z0-9_][A-Za-z0-9_.$-]{0,254}$/.test(value) ? value : null

/** What a kind accepts, normalised: null when the value is not one. */
const KIND_RULES: Readonly<Record<ConnectionFieldKind, {
  position: AddressPosition
  normalise: (value: string) => string | null
}>> = {
  subdomain: {
    position: 'label',
    normalise: (value) => new RegExp(`^${LABEL}$`).test(value.toLowerCase()) ? value.toLowerCase() : null,
  },
  host: { position: 'host', normalise: (value) => HOSTNAME.test(value.toLowerCase()) ? value.toLowerCase() : null },
  store_domain: { position: 'host', normalise: (value) => HOSTNAME.test(value.toLowerCase()) ? value.toLowerCase() : null },
  server_url: { position: 'origin', normalise: (value) => value.length <= 2048 ? httpsOrigin(value) : null },
  account_email: {
    position: null,
    normalise: (value) => /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(value) && value.length <= 320 ? value : null,
  },
  database: { position: null, normalise: (value) => /^[^\x00-\x1f\x7f]{1,200}$/.test(value) ? value : null },
  /** A sign-in name sent as the user half of a Basic credential, so it never holds a colon. */
  username: { position: null, normalise: (value) => /^[^\x00-\x1f\x7f:]{1,200}$/.test(value) ? value : null },
  /** An account's identifier at the vendor (QuickBooks' company id): safe as one path segment as written. */
  company_id: { position: 'segment', normalise: (value) => /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null },
  /** The whole MCP server address a service shows a person (Zoho CRM's generated one). */
  mcp_url: { position: 'url', normalise: (value) => value.length <= 2048 ? httpsAddress(value) : null },
  /** A name the person gave a server, database or schema at the service, as one path segment. */
  server_name: { position: 'segment', normalise: segmentName },
  database_name: { position: 'segment', normalise: segmentName },
  schema_name: { position: 'segment', normalise: segmentName },
  /**
   * An account's identifier that is also its sign-in name (Twilio's Account
   * SID, a WhatsApp Business account id): one path segment as written, and
   * safe as the user half of a Basic credential, since it holds no colon.
   */
  account_id: { position: 'segment', normalise: (value) => /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null },
  /** The vendor's id for one of the account's phone numbers (WhatsApp's phone number id), not the number. */
  phone_number_id: { position: 'segment', normalise: (value) => /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null },
  /**
   * The manager account a person reaches an account through (Google Ads'
   * `login-customer-id`). Sent only as a header's value, written without the
   * hyphens or spaces a vendor shows it with.
   */
  manager_account_id: {
    position: 'header',
    normalise: (value) => {
      const compact = value.replace(/[-\s]/g, '')
      return /^[A-Za-z0-9_]{1,64}$/.test(compact) ? compact : null
    },
  },
}

/** Whether a field may fill one whole path segment: of an address, or of an API app operation's path. */
export const connectionFieldFillsSegment = (field: Pick<ConnectionField, 'kind'>): boolean =>
  KIND_RULES[field.kind].position === 'segment'

/** Whether a field may be sent as a request header's value, which only header kinds may. */
export const connectionFieldFillsHeader = (field: Pick<ConnectionField, 'kind'>): boolean =>
  KIND_RULES[field.kind].position === 'header'

/** A field key: lower camel case, never the sealed credential's own member. */
export const CONNECTION_CREDENTIAL_MEMBER = 'apiKey'
const FieldKeySchema = z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/)
  .refine((value) => value !== CONNECTION_CREDENTIAL_MEMBER, 'This key is reserved for the credential')

export const ConnectionFieldSchema = z.object({
  key: FieldKeySchema,
  kind: ConnectionFieldKindSchema,
  /** Applied to the normalised value, after the kind's own rule. */
  pattern: z.string().min(2).max(500).refine((value) => {
    try { new RegExp(value); return value.startsWith('^') && value.endsWith('$') } catch { return false }
  }, 'An anchored regular expression'),
  /** Shown as the input's placeholder; must itself be a valid value. */
  example: z.string().min(1).max(200),
  required: z.boolean(),
}).strict().superRefine((field, ctx) => {
  const normalised = KIND_RULES[field.kind]?.normalise(field.example) ?? null
  let matches = false
  try { matches = normalised !== null && new RegExp(field.pattern).test(normalised) } catch { /* refused above */ }
  if (!matches) {
    ctx.addIssue({ code: 'custom', path: ['example'], message: 'The example is not a valid value for this field' })
  }
})
export type ConnectionField = z.infer<typeof ConnectionFieldSchema>

/** A set of fields: distinct keys, at most eight. */
export const ConnectionFieldsSchema = z.array(ConnectionFieldSchema).max(8)
  .refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length, 'Two fields share a key')

/** The values a person submits, as they typed them. */
export const ConnectionFieldInputSchema = z.record(z.string().max(64), z.string().max(2048))
export type ConnectionFieldInput = z.infer<typeof ConnectionFieldInputSchema>

/**
 * Why a value was refused: missing, malformed, not declared, an address Nessie
 * may not reach, or not the address an existing connection already uses.
 */
export type ConnectionFieldIssue = {
  key: string
  code: 'required' | 'invalid' | 'unknown' | 'unreachable' | 'different'
}
export type ConnectionFieldValues = Readonly<Record<string, string>>

/**
 * Validate submitted values against declared fields: every declared value
 * normalised by its kind and matched to its pattern, a missing required value
 * refused, an undeclared key refused. Empty optional values are dropped.
 */
export const parseConnectionFieldValues = (
  fields: readonly ConnectionField[],
  input: unknown,
): { success: true; values: ConnectionFieldValues } | { success: false; issues: ConnectionFieldIssue[] } => {
  const raw = ConnectionFieldInputSchema.safeParse(input ?? {})
  if (!raw.success) return { success: false, issues: [{ key: '', code: 'invalid' }] }
  const declared = new Set(fields.map((field) => field.key))
  const issues: ConnectionFieldIssue[] = Object.keys(raw.data)
    .filter((key) => !declared.has(key)).map((key) => ({ key, code: 'unknown' }))
  const values: Record<string, string> = {}
  for (const field of fields) {
    const typed = raw.data[field.key]?.trim() ?? ''
    if (!typed) {
      if (field.required) issues.push({ key: field.key, code: 'required' })
      continue
    }
    const normalised = KIND_RULES[field.kind].normalise(typed)
    if (normalised === null || !new RegExp(field.pattern).test(normalised)) {
      issues.push({ key: field.key, code: 'invalid' })
      continue
    }
    values[field.key] = normalised
  }
  return issues.length ? { success: false, issues } : { success: true, values }
}

const PLACEHOLDER = /\{([a-z][A-Za-z0-9]{0,31})\}/g
const HAS_PLACEHOLDER = /\{[a-z][A-Za-z0-9]{0,31}\}/
const WHOLE_PLACEHOLDER = /^\{[a-z][A-Za-z0-9]{0,31}\}$/

type ParsedTemplate = { origin: string; path: string }

/** Split a template into its origin part and its path. */
const splitTemplate = (template: string): ParsedTemplate | null => {
  const origin = /^(\{[a-z][A-Za-z0-9]{0,31}\}|https:\/\/[^/?#]+)(\/[^?#]*)?$/.exec(template)
  return origin ? { origin: origin[1] ?? '', path: origin[2] ?? '' } : null
}

/**
 * Why an address template does not fit its fields, or null when it does.
 * Placeholders name declared fields whose kind may be part of an address, and
 * stand where that kind belongs: a subdomain as the whole first label of a
 * host with at least two literal labels after it, a host as the whole host, a
 * server address as the whole origin, an MCP address as the whole template, a
 * company id or a name as one whole path segment. The rest is literal, so no
 * value can name a different domain than the template allows.
 */
export const addressTemplateIssue = (template: string, fields: readonly ConnectionField[]): string | null => {
  const parsed = splitTemplate(template)
  if (!parsed) return 'Write an HTTPS address or a {field} origin, with an optional literal path'
  const segments = parsed.path.split('/').slice(1)
  if (segments.some((segment) => HAS_PLACEHOLDER.test(segment) && !WHOLE_PLACEHOLDER.test(segment))) {
    return 'A placeholder in the path must be a whole segment'
  }
  const byKey = new Map(fields.map((field) => [field.key, field]))
  for (const match of template.matchAll(PLACEHOLDER)) {
    const field = byKey.get(match[1] ?? '')
    if (!field) return `{${match[1]}} is not a declared connection field`
    const position = KIND_RULES[field.kind].position
    if (!position || position === 'header') return `A ${field.kind} field cannot be part of an address`
    if (!field.required) return `{${field.key}} must be a required field to stand in an address`
    const whole = `{${field.key}}`
    const inPath = segments.includes(whole)
    if ((position === 'segment') !== inPath || (inPath && parsed.origin.includes(whole))) {
      return `{${field.key}} stands where a ${field.kind} cannot`
    }
    if (inPath) continue
    const host = parsed.origin.startsWith('https://') ? parsed.origin.slice('https://'.length) : null
    const labels = host?.split('.') ?? []
    const fits = position === 'url' ? template === whole
      : position === 'origin' ? parsed.origin === whole
        : position === 'host' ? host === whole
          : labels[0] === whole && labels.length >= 3 && !labels.slice(1).some((label) => HAS_PLACEHOLDER.test(label))
    if (!fits) return `{${field.key}} stands where a ${field.kind} cannot`
  }
  const filled = fillAddressTemplate(template, fields,
    Object.fromEntries(fields.map((field) => [field.key, KIND_RULES[field.kind].normalise(field.example) ?? ''])))
  return filled === null ? 'The address is not valid with the fields\' example values' : null
}

/**
 * The address for these values, or null when it cannot be built exactly as
 * the template describes: the filled address must parse as HTTPS without
 * credentials, query or fragment, and its host and path must be exactly the
 * template's with each value in its place, so no value can move the host or
 * leave its path segment.
 */
export const fillAddressTemplate = (
  template: string,
  fields: readonly ConnectionField[],
  values: ConnectionFieldValues,
): string | null => {
  const parsed = splitTemplate(template)
  if (!parsed) return null
  const byKey = new Map(fields.map((field) => [field.key, field]))
  const whole = WHOLE_PLACEHOLDER.test(template) ? byKey.get(template.slice(1, -1)) : undefined
  if (whole && KIND_RULES[whole.kind].position === 'url') {
    const value = values[whole.key]
    const normalised = value === undefined ? null : KIND_RULES[whole.kind].normalise(value)
    return normalised !== null && normalised === value && new RegExp(whole.pattern).test(value) ? normalised : null
  }
  let missing = false
  const place = (text: string): string => text.replace(PLACEHOLDER, (_match, key: string) => {
    const field = byKey.get(key)
    const value = values[key]
    const normalised = field && value !== undefined ? KIND_RULES[field.kind].normalise(value) : null
    if (normalised === null || normalised !== value || !new RegExp(field?.pattern ?? '^$').test(value)) missing = true
    return value ?? ''
  })
  const origin = place(parsed.origin)
  const path = place(parsed.path)
  if (missing) return null
  let url: URL
  try { url = new URL(`${origin}${path}`) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
  const expectedOrigin = origin.startsWith('https://') ? origin : httpsOrigin(origin)
  if (!expectedOrigin || url.origin !== new URL(expectedOrigin).origin) return null
  if (origin.startsWith('https://') && url.host !== origin.slice('https://'.length)) return null
  if (url.pathname !== (path || '/')) return null
  return `${url.origin}${path}`
}

/** The keys an address template names, in order. */
export const addressTemplateKeys = (template: string): string[] =>
  [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '')

import { z } from 'zod'

/**
 * How an API app's credential reaches the vendor (docs/standards/api-apps.md
 * → "Sign-in"). The schema is closed, and no member holds a credential: an
 * OAuth client comes from the operator or the connection, never a definition.
 */

const headerName = z.string().regex(/^[A-Za-z0-9-]{1,64}$/)
const printable = (max: number) => z.string().max(max).regex(/^[\x20-\x7e]*$/)

/**
 * One half of a Basic credential: the connection's stored credential, a value
 * the definition fixes, or a connection field the person entered with the
 * credential (WooCommerce's WordPress user name). `removeSpaces` drops the
 * spaces a vendor shows only for reading (WordPress prints application
 * passwords in groups of four and ignores the spaces).
 */
const BasicPartSchema = z.discriminatedUnion('from', [
  z.object({ from: z.literal('credential'), removeSpaces: z.literal(true).optional() }).strict(),
  z.object({ from: z.literal('fixed'), value: printable(64).min(1) }).strict(),
  z.object({ from: z.literal('field'), key: z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/) }).strict(),
])

/** An address an OAuth step goes to: HTTPS, optionally templated by connection fields, no query or fragment. */
const oauthAddress = z.string().min(1).max(2048)

/**
 * The parameters the shared sign-in flow sets itself. A definition's fixed
 * authorization parameters may name none of them, so neither can replace the
 * other.
 */
export const OAUTH_FLOW_PARAMETERS: ReadonlySet<string> = new Set([
  'response_type', 'client_id', 'redirect_uri', 'state', 'scope', 'code_challenge', 'code_challenge_method',
  'resource', 'nonce',
])

/**
 * Query parameters a vendor needs on every authorization request, fixed by
 * the definition (Google's `access_type=offline` and `prompt=consent`, without
 * which it issues no refresh token). No caller supplies or changes them.
 */
const AuthorizationParamsSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  z.string().min(1).max(200).regex(/^[\x21-\x7e]+$/),
).refine((params) => Object.keys(params).length <= 8, 'At most eight fixed authorization parameters')
  .refine((params) => !Object.keys(params).some((name) => OAUTH_FLOW_PARAMETERS.has(name)),
    'A fixed authorization parameter cannot replace one the sign-in flow sets')

export const ApiAppAuthSchema = z.discriminatedUnion('method', [
  /** A named header with a value prefix, such as Discord's `Authorization: Bot <token>`. */
  z.object({ method: z.literal('api_key'), headerName, valuePrefix: printable(32) }).strict(),
  /** `Authorization: Bearer <token>`. */
  z.object({ method: z.literal('bearer') }).strict(),
  /**
   * `Authorization: Basic base64(username:password)`, exactly one half being
   * the stored credential (Freshdesk sends its API key as the user name and
   * `X` as the password; WooCommerce sends the person's user name field and
   * their application password).
   */
  z.object({ method: z.literal('basic'), username: BasicPartSchema, password: BasicPartSchema }).strict(),
  /**
   * The credential is a path segment right after the base, written
   * `/<segmentPrefix><credential>` (Telegram: `/bot<token>/<method>`). The
   * executor encodes it, and an address that carries it is never shown.
   */
  z.object({ method: z.literal('path_token'), segmentPrefix: z.string().regex(/^[A-Za-z0-9_-]{0,16}$/) }).strict(),
  /**
   * OAuth 2 authorization code with PKCE, through the shared connector flow.
   * The client is the operator's for this token address or the person's own
   * (`clientSource: 'operator_or_instance'`).
   */
  z.object({
    method: z.literal('oauth2'),
    authorizationUrl: oauthAddress,
    tokenUrl: oauthAddress,
    scopes: z.array(z.string().regex(/^[\x21-\x7e]{1,200}$/)).max(30),
    clientSource: z.literal('operator_or_instance'),
    authorizationParams: AuthorizationParamsSchema.default({}),
  }).strict(),
]).superRefine((auth, ctx) => {
  if (auth.method !== 'basic') return
  if ((auth.username.from === 'credential') === (auth.password.from === 'credential')) {
    ctx.addIssue({ code: 'custom', message: 'Exactly one half of a Basic credential is the stored credential' })
  }
  if (auth.username.from === 'fixed' && auth.username.value.includes(':')) {
    ctx.addIssue({ code: 'custom', path: ['username'], message: 'A Basic user name cannot contain a colon' })
  }
})
export type ApiAppAuth = z.infer<typeof ApiAppAuthSchema>

/** The header the credential occupies, which no fixed header may replace; null when it travels in the address. */
export const credentialHeaderName = (auth: ApiAppAuth): string | null => {
  switch (auth.method) {
    case 'api_key': return auth.headerName
    case 'path_token': return null
    default: return 'Authorization'
  }
}

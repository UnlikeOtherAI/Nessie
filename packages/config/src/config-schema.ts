import { z } from 'zod'
import { EncryptionConfigSchema } from './encryption-key-ring.js'
import { TeamDataConfigSchema } from './team-data-config.js'
import { isBareOrigin } from './origin-allowlist.js'

export type { LocalOnlyCapability } from './local-only.js'

export const NessieModeSchema = z.enum(['hosted', 'selfHosted', 'local'])
export type NessieMode = z.infer<typeof NessieModeSchema>

export const DEFAULT_DEEPCRM_MCP_URL = 'https://api.deepcrm.live/mcp'
export const DeepCrmMcpUrlSchema = z.string().url().refine((value) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
      && !url.search && !url.hash && url.pathname === '/mcp'
  } catch { return false }
}, 'DeepCRM MCP URL must be a credential-free HTTPS /mcp endpoint without a query or fragment')

export const AuthProviderTypeSchema = z.enum([
  'oidc',
  'saml',
  'uoa',
  'local-bootstrap',
  'custom',
])
export type AuthProviderType = z.infer<typeof AuthProviderTypeSchema>

export const AuthProviderConfigSchema = z.object({
  providerId: z.string().min(1),
  type: AuthProviderTypeSchema,
  label: z.string().min(1),
  enabled: z.boolean().default(true),
  autoRedirect: z.boolean().default(false),
  issuerUrl: z.string().url().optional(),
  clientId: z.string().min(1).optional(),
  scopes: z.array(z.string().min(1)).default([]),
  mappingRules: z.record(z.string(), z.string()).default({}),
  /** Require IdP-asserted `email_verified: true` unless operator explicitly asserts pre-verified directory emails. */
  emailVerified: z.enum(['required', 'operator_asserted']).default('required'),
})
export type AuthProviderConfig = z.infer<typeof AuthProviderConfigSchema>

export const StorageProviderSchema = z.enum(['filesystem', 'gcs', 's3'])
export type StorageProvider = z.infer<typeof StorageProviderSchema>

// One value on purpose. The Pub/Sub adapter (`packages/runtime/src/pubsub-queue.ts`)
// and the worker branch that fell back from it are deleted, and so is the
// Pub/Sub terraform module; Postgres is the queue by decision
// (docs/standards/horizontal-scaling/overview.md). Keeping `'pubsub'` in the enum let a
// deployment be configured for a provider that no longer exists and then boot
// silently on Postgres anyway.
//
// The error map is the point of the block. A bare `z.enum(['local'])` rejects
// `NESSIE_QUEUE_PROVIDER=pubsub` with zod's generic "Invalid enum value.
// Expected 'local', received 'pubsub'", which tells an operator staring at a
// crashed boot nothing about *why* their working configuration stopped being
// legal. Naming the retirement in the message is what turns the rejection into
// an answer.
export const QueueProviderSchema = z.enum(['local'], {
  errorMap: (issue, ctx) => {
    if (issue.code !== z.ZodIssueCode.invalid_enum_value) {
      return { message: ctx.defaultError }
    }

    return {
      message:
        `Unsupported queue provider '${String(issue.received)}'. Postgres is the queue; `
        + "the 'pubsub' provider was retired and its adapter deleted "
        + '(docs/standards/horizontal-scaling/overview.md). Set NESSIE_QUEUE_PROVIDER=local or remove it.',
    }
  },
})
export type QueueProvider = z.infer<typeof QueueProviderSchema>

export const ModelProviderSchema = z.enum(['openai', 'kimi', 'deepseek'])
export type ModelProvider = z.infer<typeof ModelProviderSchema>

export const ModelConfigSchema = z.object({
  provider: ModelProviderSchema,
  apiKey: z.string().min(1).optional(),
  baseUrl: z.string().url().optional(),
  // Ledger's provider proxy is `/v1/:serviceId/*`, and the segment is the
  // service Ledger registers — not necessarily one of the three providers
  // Nessie compiles an adapter for. Naming it here is what lets the
  // deployment default sit on a Ledger service with no compiled adapter (for
  // example Meta's `muse-spark-*`), which reaches Ledger through the generic
  // OpenAI-compatible connector. Unset keeps today's behaviour: the segment
  // defaults to `provider`. Mirrors `embedding.serviceId`.
  serviceId: z.string().min(1).regex(/^[A-Za-z0-9._-]+$/).optional(),
  // Deprecated compatibility setting. Inference callers now declare their own
  // operational bounds; main agent responses omit an output-token request.
  maxTokens: z.number().int().positive().default(2048),
  modelName: z.string().min(1).optional(),
  temperature: z.number().min(0).max(2).default(0.2),
  // Legacy deployment setting. Agent portraits always use Ledger's OpenAI
  // service route, regardless of a previously configured image purpose.
  imagePurposeApiId: z.string().min(1).optional(),
  backends: z.array(
    z.string().url(),
  ).default([]).refine(
    (urls) => urls.map((u) => new URL(u)).every(
      (parsed) =>
        parsed.protocol === 'https:' &&
        !['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname),
    ),
    {
      message:
        'Backends must be https:// URLs and cannot point to localhost, 127.0.0.1, or internal metadata endpoints',
    },
  ),
})
export type ModelConfig = z.infer<typeof ModelConfigSchema>

// Embeddings do not have to come from the chat provider. Chat routes through
// whichever model the deployment picked (DeepSeek, Kimi, …); embeddings need a
// provider that actually serves an embeddings endpoint at the width
// `EMBEDDING_DIMENSIONS` pins. Every field is optional and every unset field
// falls back to the chat provider's, so a deployment that configures none of
// these embeds exactly as it did before this block existed.
export const EmbeddingProviderSchema = z.enum([
  'openai',
  'kimi',
  'deepseek',
  'openai-compatible',
])
export type EmbeddingProvider = z.infer<typeof EmbeddingProviderSchema>

export const EmbeddingConfigSchema = z.object({
  provider: EmbeddingProviderSchema.optional(),
  apiKey: z.string().min(1).optional(),
  baseUrl: z.string().url().optional(),
  modelName: z.string().min(1).optional(),
  // Ledger's provider proxy is `/v1/:serviceId/*`. A Ledger base URL is
  // rewritten to this segment, which is how embeddings reach `/v1/jina` while
  // chat stays on `/v1/deepseek`. Defaults to the provider name, which is only
  // meaningful for a provider Ledger exposes under its own name.
  serviceId: z.string().min(1).regex(/^[A-Za-z0-9._-]+$/).optional(),
})
export type EmbeddingConfig = z.infer<typeof EmbeddingConfigSchema>

/**
 * `NESSIE_AGENT_STORE_REVIEW_MODEL`: the model that rewrites and checks an
 * agent before it is published in the Agent Store
 * (docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "The
 * model"). Written `provider/model` and split at the first `/`, so a model id
 * may itself contain one; the provider is the Ledger service segment, as
 * `model.serviceId` is. The check is the deployment's, never an
 * organisation's: it is used whether or not the publishing organisation has
 * this model switched on. Defaults to DeepSeek's default model
 * (`DEFAULT_MODELS.deepseek` in `@nessie/runtime`'s inference catalog). A
 * deployment that does not route through Ledger names a provider it holds a
 * key for.
 */
export const DEFAULT_AGENT_STORE_REVIEW_MODEL = { provider: 'deepseek', model: 'deepseek-v4-flash' } as const

const splitProviderModel = (value: string): unknown => {
  const slash = value.indexOf('/')
  return slash === -1 ? { provider: value.trim(), model: '' } : {
    model: value.slice(slash + 1).trim(),
    provider: value.slice(0, slash).trim(),
  }
}

export const AgentStoreReviewModelSchema = z.preprocess(
  (value) => (typeof value === 'string' ? splitProviderModel(value) : value),
  z.object({
    provider: z.string().regex(/^[A-Za-z0-9._-]+$/, 'must be written provider/model, e.g. deepseek/deepseek-v4-flash'),
    model: z.string().regex(/^\S+$/, 'must be written provider/model, e.g. deepseek/deepseek-v4-flash'),
  }).strict(),
)
export type AgentStoreReviewModel = z.infer<typeof AgentStoreReviewModelSchema>

const RateLimitRuleSchema = z.object({
  max: z.number().int().positive(),
  windowMs: z.number().int().positive(),
})

export const NessieConfigSchema = z.object({
  mode: NessieModeSchema,
  integrations: z.object({
    siteAgentPilotInstallationId: z.string().uuid().optional(),
    deepCrmMcpUrl: DeepCrmMcpUrlSchema.default(DEFAULT_DEEPCRM_MCP_URL),
    // The one-line token OpenAI's plugin portal asks a publisher to serve at
    // `/.well-known/openai-apps-challenge`, proving it runs this MCP host.
    // Public by nature; absent, that path answers 404.
    openAiAppsChallenge: z.string().trim().min(1).max(512).regex(/^[\x21-\x7e]+$/).optional(),
    // Glama's ownership token for this API host, served in
    // `/.well-known/glama.json`. Per deployment, because a token in the code
    // would hand every self-hosted install to one Glama account. Public by
    // nature; absent, that path answers 404.
    glamaClaim: z.string().trim().regex(/^glama_claim_[A-Za-z0-9_-]{32}$/).optional(),
    // The Google capabilities this deployment's Google sign-in client is
    // approved for (scopes on its consent screen, verified by Google). Only
    // these are offered and requested; the rest show as not available yet and
    // their tools refuse. Unset means the set verified before Drive, Docs,
    // Sheets and Slides existed (`@nessie/schemas`
    // `GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES`), so a new capability never
    // reaches Google's consent screen until an operator lists it. Capability
    // ids, comma separated in `NESSIE_GOOGLE_APPROVED_CAPABILITIES`.
    googleApprovedCapabilities: z.preprocess(
      (value) => (typeof value === 'string' ? value.split(/[\s,]+/).filter(Boolean) : value),
      z.array(z.string().regex(/^[a-z]+\.[a-z]+$/)).min(1),
    ).optional(),
    // Whether Slack sign-in asks for the `chat:write` user scope and agents may
    // post as the person (`slack_message_post`). Off until the operator has
    // added that scope to the Slack app registration, because Slack refuses a
    // sign-in that asks for a scope the app does not list
    // (docs/standards/comms-connector.md → "Posting to Slack").
    slackPostingEnabled: z.boolean().default(false),
  }).default({}),
  // Hard ceiling on graceful shutdown. Every long-lived process (API, gateway)
  // arms a timer for this long when it starts draining and calls
  // `process.exit(1)` if the drain has not finished, so a wedged stream or a
  // hung pool cannot outlive the orchestrator's own grace period. Keep it
  // comfortably below that period (Kubernetes `terminationGracePeriodSeconds`,
  // Cloud Run's 10 s, `docker stop -t`) or the runtime SIGKILLs first and the
  // drain buys nothing.
  shutdownTimeoutMs: z.number().int().positive().default(25_000),
  // An API request at or over this many milliseconds is logged as
  // `[request.slow]` with where its time went: each UOA call and the database
  // operations that cost the most, by endpoint and operation shape only. 0
  // turns the log off.
  slowRequestMs: z.number().int().nonnegative().default(500),
  auth: z.object({
    providers: z.array(AuthProviderConfigSchema).superRefine((providers, context) => {
      const usesUoa = providers.some((provider) => provider.enabled && provider.type === 'uoa')
      const usesDirectProvider = providers.some((provider) => provider.enabled
        && (provider.type === 'oidc' || provider.type === 'custom' || provider.type === 'saml'))
      if (usesUoa && usesDirectProvider) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'UOA and direct identity providers cannot be enabled together.',
        })
      }
    }),
    autoRedirectToSso: z.boolean().default(false),
    secret: z.string().min(1).optional(),
    // Access JWT is short-lived (30 min); the long-lived refresh token (30 days)
    // in an httpOnly cookie silently renews it. See docs/deployment-modes-and-auth-spec.md.
    tokenTtlSeconds: z.number().int().positive().default(30 * 60),
    refreshTokenTtlSeconds: z.number().int().positive().default(30 * 24 * 60 * 60),
  }),
  encryption: EncryptionConfigSchema.default({ keys: {} }),
  database: z.object({
    url: z.string().min(1),
    poolMin: z.number().int().nonnegative().default(2),
    poolMax: z.number().int().positive().default(10),
    // A Prisma operation at or over this many milliseconds is logged as
    // `[db.slow-query]`, without its arguments. 0 turns the log off.
    slowQueryMs: z.number().int().nonnegative().default(250),
  }),
  storage: z.object({
    provider: StorageProviderSchema,
    bucket: z.string().min(1).optional(),
    localPath: z.string().min(1).optional(),
    // S3-compatible (MinIO) settings — only consulted when provider is 's3'.
    endpoint: z.string().min(1).optional(),
    region: z.string().min(1).optional(),
    forcePathStyle: z.boolean().optional(),
    accessKeyId: z.string().min(1).optional(),
    secretAccessKey: z.string().min(1).optional(),
    // The address of the object store **as a client sees it**, and the single
    // switch that turns signed-URL downloads on (horizontal-scaling invariant 7;
    // plan row 5.7 / audit 6.4). Unset — the default everywhere — means the API
    // proxies every download, exactly as it always has.
    //
    // It is deliberately separate from `endpoint`, which is the address the API
    // and the worker reach the store on, and deliberately not derived from it:
    // production MinIO sits on a private Docker network as `nessie-minio:9000`,
    // and a signed URL naming that host is useless to a browser. Setting this
    // asserts two things about the address that nothing here can check —
    // that clients can reach it, and that it answers with an
    // `Access-Control-Allow-Origin` covering the admin origin, because the admin
    // follows the redirect from `fetch()`. SigV4 signs the Host header, so the
    // signature is minted against this address, not `endpoint`.
    publicEndpoint: z.string().min(1).optional(),
    // The base URL at which objects under the bucket's `public/` prefix are
    // anonymously readable — `https://assets.nessie.works/nessie` names the
    // bucket's path-style address behind a public edge. It is the switch for
    // publishing large email-signature pictures straight from the store
    // (docs/standards/email-signatures.md). Setting it asserts what nothing
    // here can check: that the store allows anonymous GET on `public/*` only
    // and that the edge routes this host to it. Unset — the default — keeps
    // every non-inline signature picture on the API mirror.
    publicAssetUrl: z.string().url().optional(),
    // Upload ceiling shared by API multipart limits and the FileService quota
    // pre-check. Defaults to 5 GiB.
    maxUploadBytes: z.number().int().positive().default(5 * 1024 * 1024 * 1024),
    // The size at which a download stops being proxied and becomes a redirect
    // to a signed URL, when `publicEndpoint` makes that possible at all.
    // Defaults to 8 MiB — see SIGNED_DOWNLOAD_MIN_BYTES in @nessie/runtime for
    // why that number and not another.
    signedDownloadMinBytes: z.number().int().positive().default(8 * 1024 * 1024),
  }),
  queue: z.object({
    provider: QueueProviderSchema,
  }),
  model: ModelConfigSchema,
  embedding: EmbeddingConfigSchema.default({}),
  agentStore: z.object({
    reviewModel: AgentStoreReviewModelSchema.default(DEFAULT_AGENT_STORE_REVIEW_MODEL),
  }).default({}),
  api: z.object({
    host: z.string().min(1).default('0.0.0.0'),
    port: z.number().int().positive().default(5454),
    trustedProxyHops: z.number().int().nonnegative().default(0),
    trustedProxyPeers: z.string().optional(),
    // Brute-force limits for auth-sensitive endpoints (api/src/services/rate-limit.ts).
    // Fixed-window counters stored in Postgres (`rate_limit_buckets`); every rule is
    // `{max, windowMs}` and independently env-tunable. Defaults below mirror
    // DEFAULT_RATE_LIMIT_CONFIG and docs/deployment.md.
    rateLimit: z.object({
      loginIp: RateLimitRuleSchema.default({ max: 10, windowMs: 10 * 60_000 }),
      loginAccount: RateLimitRuleSchema.default({ max: 5, windowMs: 10 * 60_000 }),
      refreshIp: RateLimitRuleSchema.default({ max: 30, windowMs: 10 * 60_000 }),
      refreshAccount: RateLimitRuleSchema.default({ max: 20, windowMs: 10 * 60_000 }),
      bootstrapIp: RateLimitRuleSchema.default({ max: 10, windowMs: 10 * 60_000 }),
      mcpOauthIp: RateLimitRuleSchema.default({ max: 20, windowMs: 10 * 60_000 }),
      mcpSecretWriteIp: RateLimitRuleSchema.default({ max: 20, windowMs: 10 * 60_000 }),
      mcpSecretWriteAccount: RateLimitRuleSchema.default({ max: 10, windowMs: 10 * 60_000 }),
      executorDaemonIp: RateLimitRuleSchema.default({ max: 60, windowMs: 10 * 60_000 }),
      // One challenge per model-host connection, shared by every computer
      // behind one address; ten times the pairing rule it used to borrow.
      localInferenceChallengeIp: RateLimitRuleSchema.default({ max: 600, windowMs: 10 * 60_000 }),
      stepUpIp: RateLimitRuleSchema.default({ max: 10, windowMs: 10 * 60_000 }),
      stepUpAccount: RateLimitRuleSchema.default({ max: 5, windowMs: 10 * 60_000 }),
      // Showing a secret's value to a person: per person, not per address, and
      // apart from the step-up that admits it (docs/secret-management-spec.md).
      secretRevealAccount: RateLimitRuleSchema.default({ max: 30, windowMs: 10 * 60_000 }),
      // Polling is legitimately repetitive — a person may sit on the code
      // screen for a minute or two — so the account allowance is generous
      // while still bounding what one member can aim at the provider.
      // OAuth Dynamic Client Registration for the MCP endpoint. Public and
      // writes a row per call, so it has its own ceiling; generous because
      // ChatGPT registers from a handful of shared egress addresses, one
      // registration per person who connects it.
      agentClientRegistrationIp: RateLimitRuleSchema.default({ max: 60, windowMs: 10 * 60_000 }),
      subscriptionDeviceIp: RateLimitRuleSchema.default({ max: 240, windowMs: 10 * 60_000 }),
      subscriptionDeviceAccount: RateLimitRuleSchema.default({ max: 120, windowMs: 10 * 60_000 }),
      // Dictation posts an audio clip per utterance. The IP ceiling bounds an
      // unauthenticated flood; the account ceiling bounds what one signed-in
      // person can aim at the speech provider, which is billed per second.
      voiceTranscriptionIp: RateLimitRuleSchema.default({ max: 90, windowMs: 10 * 60_000 }),
      voiceTranscriptionAccount: RateLimitRuleSchema.default({ max: 60, windowMs: 10 * 60_000 }),
      telephoneVerificationIp: RateLimitRuleSchema.default({ max: 30, windowMs: 15 * 60_000 }),
      telephoneVerificationAccount: RateLimitRuleSchema.default({ max: 5, windowMs: 15 * 60_000 }),
      // A newsletter signup form is public by design (docs/standards/newsletter.md
      // → "Keeping the forms clean"). One place may submit twenty a minute with
      // a solved challenge and five without one (a plain form post), one form
      // takes six hundred an hour, and one address is sent one confirmation
      // email in five minutes and five in a day, so nobody can be mail-bombed
      // through a team's mailbox.
      newsletterSubscribeIp: RateLimitRuleSchema.default({ max: 20, windowMs: 60_000 }),
      newsletterSubscribePlainIp: RateLimitRuleSchema.default({ max: 5, windowMs: 60_000 }),
      newsletterSubscribeForm: RateLimitRuleSchema.default({ max: 600, windowMs: 60 * 60_000 }),
      newsletterSignupAddress: RateLimitRuleSchema.default({ max: 1, windowMs: 5 * 60_000 }),
      newsletterSignupAddressDay: RateLimitRuleSchema.default({ max: 5, windowMs: 24 * 60 * 60_000 }),
      // Every page with a form asks for one challenge as it loads, and the
      // answer notes where the form is live, so a place gets a page view a
      // second: generous for people, a ceiling for a script.
      newsletterChallengeIp: RateLimitRuleSchema.default({ max: 60, windowMs: 60_000 }),
      // A contact form is public by design too (docs/standards/contact-forms.md),
      // and keeps buckets of its own so a flood of one kind of form never spends
      // the other's: the same place, form and challenge limits as a signup form,
      // and one marketing confirmation email per address in five minutes and five
      // in a day, counted only when the marketing box was ticked.
      contactSubmitIp: RateLimitRuleSchema.default({ max: 20, windowMs: 60_000 }),
      contactSubmitPlainIp: RateLimitRuleSchema.default({ max: 5, windowMs: 60_000 }),
      contactSubmitForm: RateLimitRuleSchema.default({ max: 600, windowMs: 60 * 60_000 }),
      contactMarketingAddress: RateLimitRuleSchema.default({ max: 1, windowMs: 5 * 60_000 }),
      contactMarketingAddressDay: RateLimitRuleSchema.default({ max: 5, windowMs: 24 * 60 * 60_000 }),
      contactChallengeIp: RateLimitRuleSchema.default({ max: 60, windowMs: 60_000 }),
      sharedDocumentIp: RateLimitRuleSchema.default({ max: 300, windowMs: 60_000 }),
      sharedDocumentToken: RateLimitRuleSchema.default({ max: 1_200, windowMs: 60_000 }),
      // SSO authorize-URL minting used to borrow `mcpOauthIp`'s thresholds
      // because it had no rule of its own; it is a different surface and now
      // carries one (2026-09-05 review, FO3-7). Same starting numbers.
      ssoAuthorizeIp: RateLimitRuleSchema.default({ max: 20, windowMs: 10 * 60_000 }),
      // --- Buckets applied by the global hook (api/src/routes/auth-rate-limit.ts).
      // These four replace the hard-coded in-process limiter that used to run
      // beside this one with its own thresholds and its own IP keying
      // (2026-09-05 review, FO3-3/FO4-1); the numbers are the ones that
      // limiter carried.
      threadMessageIp: RateLimitRuleSchema.default({ max: 60, windowMs: 60_000 }),
      // Discovery fans one address out to DNS and several bounded HTTPS
      // requests, so it needs an IP budget even though it is authenticated.
      mailboxDiscoverIp: RateLimitRuleSchema.default({ max: 30, windowMs: 60_000 }),
      agentWriteIp: RateLimitRuleSchema.default({ max: 60, windowMs: 60_000 }),
      // `GET /api/auth/me` is public and counts users when unauthenticated.
      authMeIp: RateLimitRuleSchema.default({ max: 600, windowMs: 60_000 }),
      // `GET /api/auth/landing-teams`: the public landing asks once per page
      // view, and a signed-in answer can fan out to one UOA address read per
      // team, so it sits well below `/api/auth/me`.
      landingTeamsIp: RateLimitRuleSchema.default({ max: 120, windowMs: 60_000 }),
      // `GET /api/hosts/team`: one read per cold load of a tenant host, so a
      // person costs a handful a minute at most. It is deliberately tight
      // because the route answers "is there a team at this address" — a
      // question whose value to an attacker is entirely in being able to ask
      // it thousands of times. The membership check refuses each guess; this
      // bounds how many guesses a signed-in account gets to make.
      hostsTeamIp: RateLimitRuleSchema.default({ max: 60, windowMs: 60_000 }),
      // Unauthenticated key-guessing surface: a bearer webhook key is the only
      // thing between a caller and a trigger fire, so this is the tightest of
      // the intake buckets.
      triggerWebhookIp: RateLimitRuleSchema.default({ max: 120, windowMs: 60_000 }),
      commsWebhookIp: RateLimitRuleSchema.default({ max: 600, windowMs: 60_000 }),
      boardSourceWebhookIp: RateLimitRuleSchema.default({ max: 600, windowMs: 60_000 }),
      // Incoming channel webhooks (docs/standards/channel-webhooks.md): per
      // sending address, and per webhook so one noisy tool cannot bury a room.
      channelWebhookIp: RateLimitRuleSchema.default({ max: 600, windowMs: 60_000 }),
      channelWebhookHook: RateLimitRuleSchema.default({ max: 60, windowMs: 60_000 }),
      agentEmailInboundIp: RateLimitRuleSchema.default({ max: 600, windowMs: 60_000 }),
      // The executor daemon's session routes (claim/heartbeat/descriptor/
      // command poll + receipt/enrollment submit). `executorDaemonIp` above
      // governs the pairing challenge only: the daemon polls for commands once
      // a second (executor/src/daemon.ts), so several daemons behind one NAT
      // legitimately produce a high steady rate and this is a flood ceiling,
      // not a per-daemon budget.
      executorDaemonSessionIp: RateLimitRuleSchema.default({ max: 6_000, windowMs: 60_000 }),
      // The daemon's image upload, the one daemon route whose body is raised
      // past 1 MiB. Twice one executor's own attempt rate (60 a minute,
      // `EXECUTOR_ATTACHMENT_RATE_MAXIMUM`), so two daemons behind one NAT
      // upload at full rate and an unsigned flood is bounded before it is read.
      executorAttachmentIp: RateLimitRuleSchema.default({ max: 120, windowMs: 60_000 }),
      // Folder sync (docs/standards/folder-sync.md): the signed JSON routes,
      // a version's bytes, and an 8 MiB upload part, each apart. A download
      // carries no body and an initial sync makes one per file, so its floor
      // is twice one executor's own download window (600 a minute,
      // `FOLDER_SYNC_RATE.downloads`): two computers behind one NAT sync at
      // full rate. Per executor, after the signature, the service's own
      // windows apply too.
      executorSyncIp: RateLimitRuleSchema.default({ max: 300, windowMs: 60_000 }),
      executorSyncDownloadIp: RateLimitRuleSchema.default({ max: 1_200, windowMs: 60_000 }),
      executorSyncBytesIp: RateLimitRuleSchema.default({ max: 120, windowMs: 60_000 }),
      // Coverage-by-default floor for every route declaring `config.public`
      // that does not name a bucket above, so a new public route is limited
      // from the moment it exists instead of when somebody remembers
      // (2026-09-05 review, FO3-7/F5-5). Deliberately generous: it is a flood
      // ceiling for an unauthenticated origin, and routes that need a real
      // budget name their own bucket. A route that already guards itself in
      // its handler still counts here — the floor is additional, never a
      // replacement.
      publicRouteIp: RateLimitRuleSchema.default({ max: 1_200, windowMs: 60_000 }),
    }).default({}),
    // Public origin of the API as reachable from a user's browser (e.g.
    // https://api.nessie.works). Used to build OAuth redirect URIs minted
    // outside an HTTP request (the worker's personal assistant). Defaults to
    // localhost:{port} for local dev.
    publicUrl: z.string().url().optional(),
    // `NESSIE_LANDING_ORIGIN`: the exact origins of the public landing, e.g.
    // `https://nessie.works` and `https://www.nessie.works`. Admitted by
    // `GET /api/auth/landing-teams` only — never part of the API-wide CORS
    // allowlist (docs/standards/team-hosts.md). Empty: no landing is admitted.
    landingOrigins: z
      .array(z.string().refine(isBareOrigin, 'must be a bare http(s) origin, e.g. https://example.com'))
      .default([]),
    // `NESSIE_MCP_ALIAS_ORIGINS`: other origins that serve this API's MCP
    // endpoint at `/mcp` by proxying it, e.g. `https://nessie.works`. A
    // request arriving through one is described with that origin as its
    // resource, and sign-in accepts it as a `resource`
    // (api/src/lib/public-origin.ts). Empty: the API's own origin only.
    mcpAliasOrigins: z
      .array(z.string().refine(isBareOrigin, 'must be a bare http(s) origin, e.g. https://example.com'))
      .default([]),
  }),
  // GitHub integration for the in-app Feedback section: submitted feedback
  // becomes an issue in this repo. The token is required to actually create
  // issues; without it feedback is still stored (status "saved").
  github: z
    .object({
      token: z.string().min(1).optional(),
      // Restrict to the GitHub owner/repo charset — these are interpolated into
      // the issues API URL, so a stray slash must not redirect the token.
      owner: z.string().min(1).regex(/^[A-Za-z0-9_.-]+$/).default('UnlikeOtherAI'),
      repo: z.string().min(1).regex(/^[A-Za-z0-9_.-]+$/).default('Nessie'),
    })
    .default({ owner: 'UnlikeOtherAI', repo: 'Nessie' }),
  // Web Push (browser notifications) VAPID application-server keys. One key
  // pair per instance, generated via `node scripts/generate-vapid-keys.mjs`.
  // The public key is served to browsers so they can subscribe; the private
  // key signs the per-request VAPID JWT in the worker. Absent ⇒ web push off.
  webPush: z
    .object({
      publicKey: z.string().min(1).optional(),
      privateKey: z.string().min(1).optional(),
      subject: z.string().min(1).optional(),
    })
    .default({}),
  // Hosted agent mailboxes (docs/plans/2026-09-02-agent-email.md Model B).
  // Amazon SES is integrated directly: the deployment's own SES account sends
  // and receives, so an address is unique per deployment and no intermediary
  // service exists. The feature is OFF unless region + domain + inbound bucket
  // + SNS topic are all present; partial configuration is named at startup
  // rather than degraded silently (see `resolveAgentEmailReadiness`).
  // Credentials are optional: with none set the AWS SDK default chain applies,
  // which is how an instance profile / IRSA role is used.
  email: z
    .object({
      sesRegion: z.string().min(1).optional(),
      accessKeyId: z.string().min(1).optional(),
      secretAccessKey: z.string().min(1).optional(),
      domain: z.string().min(1).optional(),
      inboundBucket: z.string().min(1).optional(),
      inboundPrefix: z.string().default(''),
      snsTopicArn: z.string().min(1).optional(),
      configurationSet: z.string().min(1).optional(),
      inboundRetentionDays: z.number().int().nonnegative().default(30),
      customDomains: z.boolean().default(false),
      maxSendsPerHour: z.number().int().positive().default(30),
      maxInboundBytes: z.number().int().positive().default(25 * 1024 * 1024),
    })
    .default({}),
  // Automatic team access after sign-in, by DNS-verified email domain
  // (docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md).
  // The instance rollout gate, and the one that is fail-closed: with it off the
  // routes answer 404 and the admin tab is absent. The per-organisation
  // emergency stop is a ScopedSetting, not another env var.
  automaticMembership: z
    .object({
      enabled: z.boolean().default(false),
    })
    .default({}),
  // Team databases (docs/plans/2026-11-17-team-databases/storage.md).
  teamData: TeamDataConfigSchema.default({}),
  // Deployment-level allowlists for gcloud execution provisioning (fail-closed when empty).
  execution: z
    .object({
      gcloudAllowedProjects: z.array(z.string().min(1)).default([]),
      gcloudAllowedServiceAccounts: z.array(z.string().min(1)).default([]),
    })
    .default({}),
})
export type NessieConfig = z.infer<typeof NessieConfigSchema>

// No `hasRedis`, and no `hasPubSub`: `redis.enabled` had no environment mapping
// and nothing ever read `config.redis`, and `hasPubSub` could only ever be true
// for a queue provider that no longer exists. Postgres is the queue and the
// realtime bus by decision (docs/standards/horizontal-scaling/overview.md), so there is
// nothing for either of them to describe.
export const RuntimeCapabilitiesSchema = z.object({
  hasObjectStorage: z.boolean(),
  hasExternalAuth: z.boolean(),
  hasModelProvider: z.boolean(),
})
export type RuntimeCapabilities = z.infer<typeof RuntimeCapabilitiesSchema>

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  type NessieConfig,
  NessieConfigSchema,
  type NessieMode,
  type RuntimeCapabilities,
  RuntimeCapabilitiesSchema,
  DEFAULT_AGENT_STORE_REVIEW_MODEL,
  DEFAULT_DEEPCRM_MCP_URL,
} from './config-schema.js'
import { assertLocalOnlyCapability, FILESYSTEM_STORAGE } from './local-only.js'
import { parseEncryptionKeyRingEnv } from './encryption-key-ring.js'
import { parseOriginAllowlist } from './origin-allowlist.js'
import { applyTeamDataEnv, DEFAULT_TEAM_DATA_CONFIG } from './team-data-config.js'
import { ConfigEnvMap } from './config-env-map.js'

export { ConfigEnvMap }

export type LoadConfigOptions = {
  argv?: string[]
  configPath?: string
  cwd?: string
  env?: NodeJS.ProcessEnv
}

type JsonObject = Record<string, unknown>

// Local Postgres default. Derives the role from the environment (same precedence
// libpq/psql use) instead of hard-coding a single developer's username, and
// targets the canonical local database `nessie`. Overridden by DATABASE_URL /
// NESSIE_DB_URL whenever they are set.
const localPostgresUser = (): string =>
  process.env['PGUSER']
  ?? process.env['USER']
  ?? process.env['LOGNAME']
  ?? process.env['USERNAME']
  ?? 'postgres'

/**
 * Where the filesystem storage backend keeps uploaded bytes in local mode.
 *
 * Absolute, and outside the checkout, for the same two reasons the local
 * database is a named Docker volume (docs/standards/local-state.md):
 *
 * 1. It must not be deleted by `git worktree remove`. `.nessie/storage`
 *    resolved against the working directory, so the store lived inside
 *    whichever tree started the API — and every working tree is temporary.
 * 2. It must be SHARED. Every tree talks to one local Postgres, so a row
 *    written from one checkout names bytes that every other checkout has to
 *    be able to read. A per-tree store meant an agent's canonical Markdown
 *    read back as "Markdown attachment bytes not found" from anywhere else.
 *
 * Local mode only: `FILESYSTEM_STORAGE` is a local-only capability, and every
 * other mode runs object storage. `NESSIE_STORAGE_LOCAL_PATH` overrides it.
 */
const LOCAL_STORAGE_PATH = join(homedir(), '.nessie', 'storage')

const DEFAULT_LOCAL_DATABASE_URL =
  `postgresql://${encodeURIComponent(localPostgresUser())}`
  + `@${process.env['PGHOST'] ?? 'localhost'}:${process.env['PGPORT'] ?? '5432'}/nessie`

const DEFAULT_CONFIG: NessieConfig = {
  mode: 'local',
  integrations: { deepCrmMcpUrl: DEFAULT_DEEPCRM_MCP_URL, slackPostingEnabled: false },
  shutdownTimeoutMs: 25_000,
  slowRequestMs: 500,
  auth: {
    providers: [],
    autoRedirectToSso: false,
    tokenTtlSeconds: 30 * 60,
    refreshTokenTtlSeconds: 30 * 24 * 60 * 60,
  },
  encryption: {
    keys: {},
  },
  database: {
    url: DEFAULT_LOCAL_DATABASE_URL,
    poolMin: 2,
    poolMax: 10,
    slowQueryMs: 250,
  },
  storage: {
    provider: 'filesystem',
    localPath: LOCAL_STORAGE_PATH,
    maxUploadBytes: 5 * 1024 * 1024 * 1024,
    signedDownloadMinBytes: 8 * 1024 * 1024,
  },
  queue: {
    provider: 'local',
  },
  model: {
    provider: 'openai',
    maxTokens: 2048,
    temperature: 0.2,
    backends: [],
  },
  embedding: {},
  agentStore: { reviewModel: { ...DEFAULT_AGENT_STORE_REVIEW_MODEL } },
  api: {
    host: '0.0.0.0',
    port: 5454,
    trustedProxyHops: 0,
    rateLimit: {
      loginIp: { max: 10, windowMs: 10 * 60_000 },
      loginAccount: { max: 5, windowMs: 10 * 60_000 },
      refreshIp: { max: 30, windowMs: 10 * 60_000 },
      refreshAccount: { max: 20, windowMs: 10 * 60_000 },
      bootstrapIp: { max: 10, windowMs: 10 * 60_000 },
      mcpOauthIp: { max: 20, windowMs: 10 * 60_000 },
      mcpSecretWriteIp: { max: 20, windowMs: 10 * 60_000 },
      mcpSecretWriteAccount: { max: 10, windowMs: 10 * 60_000 },
      executorDaemonIp: { max: 60, windowMs: 10 * 60_000 },
      localInferenceChallengeIp: { max: 600, windowMs: 10 * 60_000 },
      stepUpIp: { max: 10, windowMs: 10 * 60_000 },
      stepUpAccount: { max: 5, windowMs: 10 * 60_000 },
      secretRevealAccount: { max: 30, windowMs: 10 * 60_000 },
      agentClientRegistrationIp: { max: 60, windowMs: 10 * 60_000 },
      subscriptionDeviceIp: { max: 240, windowMs: 10 * 60_000 },
      subscriptionDeviceAccount: { max: 120, windowMs: 10 * 60_000 },
      voiceTranscriptionIp: { max: 90, windowMs: 10 * 60_000 },
      voiceTranscriptionAccount: { max: 60, windowMs: 10 * 60_000 },
      telephoneVerificationIp: { max: 30, windowMs: 15 * 60_000 },
      telephoneVerificationAccount: { max: 5, windowMs: 15 * 60_000 },
      newsletterSubscribeIp: { max: 20, windowMs: 60_000 },
      newsletterSubscribeForm: { max: 600, windowMs: 60 * 60_000 },
      newsletterSignupAddress: { max: 1, windowMs: 5 * 60_000 },
      newsletterSubscribePlainIp: { max: 5, windowMs: 60_000 },
      newsletterSignupAddressDay: { max: 5, windowMs: 24 * 60 * 60_000 },
      newsletterChallengeIp: { max: 60, windowMs: 60_000 },
      contactSubmitIp: { max: 20, windowMs: 60_000 },
      contactSubmitPlainIp: { max: 5, windowMs: 60_000 },
      contactSubmitForm: { max: 600, windowMs: 60 * 60_000 },
      contactMarketingAddress: { max: 1, windowMs: 5 * 60_000 },
      contactMarketingAddressDay: { max: 5, windowMs: 24 * 60 * 60_000 },
      contactChallengeIp: { max: 60, windowMs: 60_000 },
      sharedDocumentIp: { max: 300, windowMs: 60_000 },
      sharedDocumentToken: { max: 1_200, windowMs: 60_000 },
      ssoAuthorizeIp: { max: 20, windowMs: 10 * 60_000 },
      threadMessageIp: { max: 60, windowMs: 60_000 },
      mailboxDiscoverIp: { max: 30, windowMs: 60_000 },
      agentWriteIp: { max: 60, windowMs: 60_000 },
      authMeIp: { max: 600, windowMs: 60_000 },
      landingTeamsIp: { max: 120, windowMs: 60_000 },
      hostsTeamIp: { max: 60, windowMs: 60_000 },
      triggerWebhookIp: { max: 120, windowMs: 60_000 },
      commsWebhookIp: { max: 600, windowMs: 60_000 },
      boardSourceWebhookIp: { max: 600, windowMs: 60_000 },
      channelWebhookIp: { max: 600, windowMs: 60_000 },
      channelWebhookHook: { max: 60, windowMs: 60_000 },
      agentEmailInboundIp: { max: 600, windowMs: 60_000 },
      executorDaemonSessionIp: { max: 6_000, windowMs: 60_000 },
      executorAttachmentIp: { max: 120, windowMs: 60_000 },
      executorSyncIp: { max: 300, windowMs: 60_000 },
      executorSyncDownloadIp: { max: 1_200, windowMs: 60_000 },
      executorSyncBytesIp: { max: 120, windowMs: 60_000 },
      publicRouteIp: { max: 1_200, windowMs: 60_000 },
    },
    landingOrigins: [],
    mcpAliasOrigins: [],
  },
  github: {
    owner: 'UnlikeOtherAI',
    repo: 'Nessie',
  },
  webPush: {},
  email: {
    inboundPrefix: '',
    inboundRetentionDays: 30,
    customDomains: false,
    maxSendsPerHour: 30,
    maxInboundBytes: 25 * 1024 * 1024,
  },
  automaticMembership: {
    enabled: false,
  },
  teamData: DEFAULT_TEAM_DATA_CONFIG,
  execution: {
    gcloudAllowedProjects: [],
    gcloudAllowedServiceAccounts: [],
  },
}

const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const coerceScalar = (path: string, value: string): boolean | number | string => {
  // Key labels and key material are opaque strings, including labels such as "001".
  if (path.startsWith('encryption.')) return value

  if (value === 'true') {
    return true
  }

  if (value === 'false') {
    return false
  }

  if (value !== '' && !Number.isNaN(Number(value))) {
    return Number(value)
  }

  return value
}

const setByPath = (target: JsonObject, path: string, value: unknown): void => {
  const segments = path.split('.')
  let current = target

  for (const segment of segments.slice(0, -1)) {
    const existing = current[segment]
    if (!isJsonObject(existing)) {
      current[segment] = {}
    }
    current = current[segment] as JsonObject
  }

  const lastSegment = segments.at(-1)
  if (!lastSegment) {
    return
  }

  current[lastSegment] = value
}

const mergeObjects = (base: JsonObject, override: JsonObject): JsonObject => {
  const result: JsonObject = { ...base }

  for (const [key, value] of Object.entries(override)) {
    const existing = result[key]

    if (isJsonObject(existing) && isJsonObject(value)) {
      result[key] = mergeObjects(existing, value)
      continue
    }

    result[key] = value
  }

  return result
}

const loadConfigFile = (cwd: string, configPath?: string): JsonObject => {
  const candidate = resolve(cwd, configPath ?? 'nessie.config.json')
  if (!existsSync(candidate)) {
    return {}
  }

  const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as unknown
  if (!isJsonObject(parsed)) {
    throw new Error(`Config file must contain a JSON object: ${candidate}`)
  }

  return parsed
}

const loadEnvOverrides = (env: NodeJS.ProcessEnv): JsonObject => {
  const overrides: JsonObject = {}

  for (const [envKey, configPath] of Object.entries(ConfigEnvMap)) {
    const value = env[envKey]
    // An explicitly emptied variable (`DATABASE_URL= pnpm test` unsets the
    // database for a run) means "no override", not the empty string — only
    // `undefined` marks a variable unset, and an empty string would fail the
    // schema's `min(1)` checks and crash every process that loads config.
    if (value !== undefined && value !== '') {
      setByPath(overrides, configPath, coerceScalar(configPath, value))
    }
  }

  // A JSON object keeps a versioned key-ring usable in ordinary secret
  // injectors without inventing an unbounded set of environment variable
  // names. It is parsed here, before the schema validates key versions and
  // root lengths. The value is never logged or reflected in diagnostics.
  const keyRing = parseEncryptionKeyRingEnv(env.NESSIE_ENCRYPTION_KEY_RING)
  if (keyRing) setByPath(overrides, 'encryption.keys', keyRing)
  applyTeamDataEnv(env, (path, value) => setByPath(overrides, path, value))

  if (
    (env.NESSIE_DB_URL === undefined || env.NESSIE_DB_URL === '') &&
    env.DATABASE_URL !== undefined &&
    env.DATABASE_URL !== ''
  ) {
    setByPath(overrides, 'database.url', env.DATABASE_URL)
  }

  // Container runtimes that pick the port for you (Cloud Run, Heroku, Fly)
  // inject `PORT` and nothing else. Accept it as a *lower-precedence* fallback:
  // an explicit `NESSIE_API_PORT` is a deliberate operator choice and still
  // wins, so pinning the production container's internal port keeps working
  // even where the platform also sets `PORT`.
  if (
    (env.NESSIE_API_PORT === undefined || env.NESSIE_API_PORT === '') &&
    env.PORT !== undefined &&
    env.PORT !== ''
  ) {
    setByPath(overrides, 'api.port', coerceScalar('api.port', env.PORT))
  }

  const firstNonEmpty = (...values: Array<string | undefined>): string | undefined =>
    values.find((value) => value !== undefined && value !== '')

  const modelProvider =
    firstNonEmpty(env.NESSIE_MODEL_PROVIDER, env.LLM_PROVIDER) ??
    (env.KIMI_API_KEY !== undefined
      ? 'kimi'
      : env.DEEPSEEK_API_KEY !== undefined
          ? 'deepseek'
        : env.OPENAI_CHAT_API_KEY !== undefined || env.OPENAI_API_KEY !== undefined
          ? 'openai'
          : undefined)

  if (modelProvider !== undefined) {
    setByPath(overrides, 'model.provider', modelProvider)
  }

  const modelName = firstNonEmpty(env.NESSIE_MODEL_NAME)
  if (modelName !== undefined) {
    setByPath(overrides, 'model.modelName', modelName)
  }

  const modelApiKey =
    firstNonEmpty(env.NESSIE_MODEL_API_KEY) ??
    (modelProvider === 'kimi'
      ? env.KIMI_API_KEY
      : modelProvider === 'deepseek'
          ? env.DEEPSEEK_API_KEY
        : modelProvider === 'openai'
          ? env.OPENAI_CHAT_API_KEY ?? env.OPENAI_API_KEY
          : undefined)

  if (modelApiKey !== undefined) {
    setByPath(overrides, 'model.apiKey', modelApiKey)
  }

  // Parse comma-separated NESSIE_MODEL_BACKENDS into a string[] for model.backends
  if (env.NESSIE_MODEL_BACKENDS !== undefined) {
    const raw = env.NESSIE_MODEL_BACKENDS
    const parsed = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    setByPath(overrides, 'model.backends', parsed)
  }

  if (env.NESSIE_GCLOUD_ALLOWED_PROJECTS !== undefined) {
    const parsed = env.NESSIE_GCLOUD_ALLOWED_PROJECTS
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    setByPath(overrides, 'execution.gcloudAllowedProjects', parsed)
  }
  if (env.NESSIE_GCLOUD_ALLOWED_SERVICE_ACCOUNTS !== undefined) {
    const parsed = env.NESSIE_GCLOUD_ALLOWED_SERVICE_ACCOUNTS
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    setByPath(overrides, 'execution.gcloudAllowedServiceAccounts', parsed)
  }

  return overrides
}

const loadCliOverrides = (argv: string[]): JsonObject => {
  const overrides: JsonObject = {}

  for (const arg of argv) {
    if (!arg.startsWith('--')) {
      continue
    }

    const equalsIndex = arg.indexOf('=')
    if (equalsIndex <= 2) {
      continue
    }

    const path = arg.slice(2, equalsIndex)
    const value = arg.slice(equalsIndex + 1)
    setByPath(overrides, path, coerceScalar(path, value))
  }

  return overrides
}

export const deriveRuntimeCapabilities = (config: NessieConfig): RuntimeCapabilities =>
  RuntimeCapabilitiesSchema.parse({
    hasObjectStorage: config.storage.provider !== 'filesystem',
    hasExternalAuth: config.auth.providers.some(
      (provider) => provider.enabled && provider.type !== 'local-bootstrap',
    ),
    hasModelProvider: Boolean(config.model.apiKey),
  })

export const loadConfig = (options: LoadConfigOptions = {}): NessieConfig => {
  const cwd = options.cwd ?? process.cwd()
  const env = options.env ?? process.env
  const argv = options.argv ?? process.argv.slice(2)
  const configPath = options.configPath ?? env.NESSIE_CONFIG_PATH

  const merged = mergeObjects(
    mergeObjects(
      mergeObjects(DEFAULT_CONFIG as JsonObject, loadConfigFile(cwd, configPath)),
      loadEnvOverrides(env),
    ),
    loadCliOverrides(argv),
  )
  // A list, so it cannot ride the scalar env map. Parsed strictly here so a
  // malformed entry refuses to start rather than silently never matching.
  if (env.NESSIE_LANDING_ORIGIN !== undefined) {
    setByPath(merged, 'api.landingOrigins', parseOriginAllowlist(env.NESSIE_LANDING_ORIGIN, 'NESSIE_LANDING_ORIGIN'))
  }
  if (env.NESSIE_MCP_ALIAS_ORIGINS !== undefined) {
    setByPath(merged, 'api.mcpAliasOrigins',
      parseOriginAllowlist(env.NESSIE_MCP_ALIAS_ORIGINS, 'NESSIE_MCP_ALIAS_ORIGINS'))
  }

  const config = NessieConfigSchema.parse(merged)

  // Invariant 7 (docs/standards/horizontal-scaling/overview.md). This is the one
  // single-host capability that is configuration, and both the API and the
  // worker load config before they do anything else, so this is the earliest
  // point at which either can refuse it.
  if (config.storage.provider === 'filesystem') {
    assertLocalOnlyCapability(config.mode, FILESYSTEM_STORAGE)
  }

  return config
}

let gateMode: NessieMode | undefined

/**
 * The mode the single-host gates in `local-only.ts` ask about, resolved once
 * per process.
 *
 * `loadConfig` is deliberately not memoised — it re-reads `nessie.config.json`
 * off disk, walks the whole env map and re-runs the entire `NessieConfigSchema`
 * parse on every call — and the gates sit on the run's hot path: one call per
 * builtin tool dispatch, one per execution-environment probe and provision.
 * They must not pay that each time. Caching also makes the answer stable: a
 * process cannot decide halfway through a run that it is a different kind of
 * deployment than it was a moment earlier.
 *
 * The mode is fixed for the life of a container — it comes from the environment
 * the container was started with — so there is nothing to invalidate.
 */
export const localOnlyGateMode = (): NessieMode => (gateMode ??= loadConfig().mode)

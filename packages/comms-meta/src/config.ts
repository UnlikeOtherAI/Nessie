/**
 * The deployment's Meta app, read directly from the environment by the API and
 * the worker (docs/plans/2026-09-28-comms/meta-channels.md §11).
 */
export const META_ENV = {
  appId: 'NESSIE_META_APP_ID',
  appSecret: 'NESSIE_META_APP_SECRET',
  webhookVerifyToken: 'NESSIE_META_WEBHOOK_VERIFY_TOKEN',
  loginConfigId: 'NESSIE_META_LOGIN_CONFIG_ID',
  whatsAppLoginConfigId: 'NESSIE_WHATSAPP_LOGIN_CONFIG_ID',
  graphVersion: 'NESSIE_META_GRAPH_VERSION',
  humanAgentTag: 'NESSIE_META_HUMAN_AGENT_TAG',
} as const

export const META_DEFAULT_GRAPH_VERSION = 'v26.0'

export type MetaAppConfig = {
  appId: string
  appSecret: string
  webhookVerifyToken: string
  /** A Facebook Login for Business configuration; without it the permissions are sent as `scope`. */
  loginConfigId: string | null
  whatsAppLoginConfigId?: string
  graphVersion: string
  /** True only when Meta granted this deployment the Human Agent feature. */
  humanAgentTag: boolean
}

export type MetaConfigState =
  | { status: 'configured'; config: MetaAppConfig }
  | { status: 'not_configured' }
  /** `missing` names the variables, never their values. */
  | { status: 'partial'; missing: string[] }

/** A version is a path segment of every Graph call, so only Meta's own shape is accepted. */
const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/

const read = (env: Record<string, string | undefined>, name: string): string | null => {
  const value = env[name]?.trim()
  return value ? value : null
}

/**
 * The Meta feature is on only when all three required variables are set. Some
 * but not all of them, or a Graph version that is not `vNN.N`, is `partial`:
 * the feature stays off and the caller logs the names.
 */
export const readMetaAppConfig = (env: Record<string, string | undefined>): MetaConfigState => {
  const appId = read(env, META_ENV.appId)
  const appSecret = read(env, META_ENV.appSecret)
  const webhookVerifyToken = read(env, META_ENV.webhookVerifyToken)
  if (!appId && !appSecret && !webhookVerifyToken) return { status: 'not_configured' }
  const graphVersion = read(env, META_ENV.graphVersion) ?? META_DEFAULT_GRAPH_VERSION
  if (!appId || !appSecret || !webhookVerifyToken || !GRAPH_VERSION_PATTERN.test(graphVersion)) {
    return {
      status: 'partial',
      missing: [
        ...(appId ? [] : [META_ENV.appId]),
        ...(appSecret ? [] : [META_ENV.appSecret]),
        ...(webhookVerifyToken ? [] : [META_ENV.webhookVerifyToken]),
        ...(GRAPH_VERSION_PATTERN.test(graphVersion) ? [] : [META_ENV.graphVersion]),
      ],
    }
  }
  return {
    status: 'configured',
    config: {
      appId,
      appSecret,
      webhookVerifyToken,
      loginConfigId: read(env, META_ENV.loginConfigId),
      ...(read(env, META_ENV.whatsAppLoginConfigId)
        ? { whatsAppLoginConfigId: read(env, META_ENV.whatsAppLoginConfigId)! } : {}),
      graphVersion,
      humanAgentTag: read(env, META_ENV.humanAgentTag) === 'true',
    },
  }
}

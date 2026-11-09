const UOA_DEFAULT_BASE_URL = 'https://authentication.unlikeotherai.com'

/** The authenticator's public origin: `UOA_BASE_URL`, or UOA's own default (as the worker uses). */
export const resolveUoaBaseUrl = (env: NodeJS.ProcessEnv = process.env): string =>
  (env.UOA_BASE_URL?.trim() || UOA_DEFAULT_BASE_URL).replace(/\/$/, '')

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WEB_SENTRY_DSN?: string
  readonly VITE_SENTRY_DSN?: string
  readonly VITE_SENTRY_RELEASE?: string
  readonly VITE_SENTRY_ENVIRONMENT?: string
  /** API origin the signed-in team list is read from; defaults to https://api.nessie.works. */
  readonly VITE_NESSIE_API_ORIGIN?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

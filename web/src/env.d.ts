/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly NESSIE_LICENCE: string
  readonly VITE_WEB_SENTRY_DSN?: string
  readonly VITE_SENTRY_DSN?: string
  readonly VITE_SENTRY_RELEASE?: string
  readonly VITE_SENTRY_ENVIRONMENT?: string
  /** API origin the signed-in team list is read from; defaults to https://api.nessie.works. */
  readonly VITE_NESSIE_API_ORIGIN?: string
  /** The website chat key the landing page mounts Nessie's own bubble with; absent, no bubble. */
  readonly VITE_NESSIE_CHAT_KEY?: string
  /** Dev server only: `family` serves family.nessie.works instead of nessie.works. */
  readonly VITE_NESSIE_SITE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

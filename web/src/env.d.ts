/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API origin the signed-in team list is read from; defaults to https://api.nessie.works. */
  readonly VITE_NESSIE_API_ORIGIN?: string
  /** The website chat key the landing page mounts Nessie's own bubble with; absent, no bubble. */
  readonly VITE_NESSIE_CHAT_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

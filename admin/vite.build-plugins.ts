// What every production build of the admin does beyond Vite's own work, and
// why a build's scripts are the same wherever it runs. vite.config.ts adds
// these for `vite build` only.
//
// The size check (scripts/check-bundle-budget.mjs) measures the scripts a
// browser downloads first. On 23 November 2026 CI's Build check measured an
// entry of 4,241,502 bytes and the hosted image, from the same commit,
// 4,325,445. The 83,943 bytes between them were:
//   83,487  the DSN. A build without one compiled `installErrorReporting` to
//           its early return, and the bundler dropped what only the rest of
//           it reaches: 135 modules of @sentry/core, @sentry/browser and
//           @sentry/browser-utils. The DSN and the commit were also string
//           constants in the entry.
//      415  the Sentry plugin's stamp, written only by a build that holds the
//           upload token: the chunk's debug ID and, in each of the seven
//           first-load chunks, the commit.
//       41  the rest: VITE_API_BASE_URL, which the image sets.
// The first two are removed here, so the same source builds the same scripts
// on a laptop, in CI and in the image, given the same VITE_API_BASE_URL. CI's
// Build check is given the image's (.github/workflows/ci.yml). Two builds of
// one commit, with and without a DSN, write the same scripts byte for byte.
import { existsSync, mkdirSync, renameSync, rmdirSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import type { Plugin, PluginOption } from 'vite'

type BuildEnvironment = Record<string, string | undefined>

// What a deployment decides about error reporting, where reports go and which
// release this is, is written on the entry document, and the scripts read it
// from there. They hold no DSN and no commit, and the SDK is always in the
// build: a document with no DSN turns reporting off when the page starts, as
// an empty constant used to when the build ran. A release that changes no
// admin code therefore leaves every browser's cached scripts valid.
const SENTRY_DOCUMENT_VALUES = {
  VITE_SENTRY_DSN: 'nessie-sentry-dsn',
  VITE_SENTRY_RELEASE: 'nessie-sentry-release',
} as const

/** `data-nessie-sentry-dsn` is `dataset.nessieSentryDsn`: the DOM's own rule, so the two cannot disagree. */
const datasetProperty = (name: string): string =>
  name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())

/** `import.meta.env.VITE_SENTRY_*` in the scripts, as reads of the entry document. */
export const sentryDocumentDefines: Record<string, string> = Object.fromEntries(
  Object.entries(SENTRY_DOCUMENT_VALUES).map(([variable, name]) => [
    `import.meta.env.${variable}`, `document.documentElement.dataset.${datasetProperty(name)}`,
  ]))

/** The entry document with this deployment's error-reporting values on its root element. */
export const writeSentryDocumentValues = (html: string, env: BuildEnvironment): string => {
  const attributes = Object.entries(SENTRY_DOCUMENT_VALUES).flatMap(([variable, name]) => {
    const value = env[variable]?.trim()
    return value
      ? [` data-${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`]
      : []
  }).join('')
  if (!attributes) return html
  if (!/<html\b/i.test(html)) {
    throw new Error('The entry document has no <html> element to carry its error-reporting values')
  }
  return html.replace(/<html\b/i, (tag) => `${tag}${attributes}`)
}

const sentryDocumentValues = (env: BuildEnvironment): Plugin => ({
  name: 'nessie-sentry-document-values',
  transformIndexHtml: (html) => writeSentryDocumentValues(html, env),
})

// Every production build is stamped by the Sentry plugin, with or without the
// upload token: each chunk carries its debug ID, a hash of the chunk, so a
// build without the token has the hosted build's files. Only a build with the
// token creates a release and uploads source maps; without it the plugin
// contacts nothing. The release is never injected into the scripts: the SDK is
// given it from the entry document, and a commit written into every first-load
// chunk changed the vendor chunk on every deploy.
const sentryStamps = (env: BuildEnvironment, upload: boolean): PluginOption => sentryVitePlugin(upload ? {
  org: env.SENTRY_ORG ?? 'unlikeotherai',
  project: env.SENTRY_PROJECT ?? 'nessie-admin',
  authToken: env.SENTRY_AUTH_TOKEN,
  release: { name: env.VITE_SENTRY_RELEASE, inject: false },
  sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
} : {
  silent: true,
  telemetry: false,
  release: { name: 'not-uploaded', inject: false, create: false, finalize: false },
  sourcemaps: { disable: 'disable-upload' },
})

// Vite's manifest says which chunk holds which module; the size check reads it
// (scripts/check-bundle-budget.mjs finds it by the same rule). Everything in
// the output directory is served and enters the native release inventory, so
// the manifest is moved beside that directory instead of staying in it:
// `dist` → `build/dist/vite-manifest.json`.
const manifestBesideOutput = (): Plugin => {
  let outDir = ''
  return {
    name: 'nessie-manifest-beside-output',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    writeBundle: {
      sequential: true,
      order: 'post',
      handler() {
        const written = join(outDir, '.vite', 'manifest.json')
        if (!existsSync(written)) return
        const records = resolve(outDir, '..', 'build', basename(outDir))
        mkdirSync(records, { recursive: true })
        renameSync(written, join(records, 'vite-manifest.json'))
        try {
          rmdirSync(join(outDir, '.vite'))
        } catch {
          // Vite wrote something else there; it stays.
        }
      },
    },
  }
}

/** The admin's own build plugins. `upload` is whether this build holds the source-map upload token. */
export const adminBuildPlugins = (env: BuildEnvironment, upload: boolean): PluginOption[] => [
  sentryDocumentValues(env),
  manifestBesideOutput(),
  sentryStamps(env, upload),
]

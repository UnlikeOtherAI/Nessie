import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { componentIndex } from './vite.component-index'
import { adminBuildPlugins, sentryDocumentDefines } from './vite.build-plugins'
import { LOCALE_URLS_VIRTUAL_ID, localeAssets } from './vite.locale-assets'
import { resolveAdminPort, resolveApiPort } from '../scripts/dev-ports.mjs'

const apiPort = String(resolveApiPort())
const adminPort = resolveAdminPort()

// The isolated fixtures read @nessie/schemas from source. Each entry of its
// export map becomes an alias to that entry's source file, longest first, so
// a subpath import (`@nessie/schemas/team-interface`) reaches its own file
// rather than being rewritten under the bare name's `src/index.ts`.
const schemasSourceAliases = () => {
  const root = resolve(__dirname, '../packages/schemas')
  const exportsMap = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).exports as
    Record<string, { types: string }>
  return Object.entries(exportsMap)
    .map(([subpath, target]) => ({ find: `@nessie/schemas${subpath.slice(1)}`, replacement: resolve(root, target.types) }))
    .sort((left, right) => right.find.length - left.find.length)
}

const apiProxy = {
  '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true, ws: true },
}

const VENDOR_PACKAGES = new Set([
  'react', 'react-dom', 'scheduler',
  'react-router', 'react-router-dom', 'cookie', 'set-cookie-parser',
  '@tanstack/react-query', '@tanstack/query-core',
  'i18next', 'react-i18next', 'html-parse-stringify', 'void-elements', 'use-sync-external-store',
  'zod',
])
const PACKAGE_NAME = /.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/

const vendorChunk = (id: string): 'vendor' | undefined => {
  if (id.startsWith('\0commonjsHelpers')) return 'vendor'
  const name = PACKAGE_NAME.exec(id)?.[1]?.replace('\\', '/')
  return name && VENDOR_PACKAGES.has(name) ? 'vendor' : undefined
}

const LOCALE_NAMESPACE = /[\\/]i18n[\\/]locales[\\/]([^\\/]+)[\\/]([^\\/]+)\.json$/
const I18N_RUNTIME = new RegExp(
  '[\\\\/]src[\\\\/]i18n[\\\\/]'
  + '(?:i18n|catalogs|locale-catalog-loader\\.browser|languages|namespaces|locale-cookie|interface-languages)'
  + '\\.(?:ts|json)$',
)

const bundleChunk = (id: string): string | undefined => {
  const [, locale, namespace] = LOCALE_NAMESPACE.exec(id) ?? []
  if (locale && namespace) return `i18n-${locale}-${namespace}`
  if (id === `\0${LOCALE_URLS_VIRTUAL_ID}` || I18N_RUNTIME.test(id)) return 'i18n-runtime'
  return vendorChunk(id)
}

// Definition-only workspace packages have no import-time side effects, so Rollup
// can place each module in the lazy chunks that use it instead of `entry`.
const DEFINITION_ONLY_PACKAGES =
  /[\\/](?:packages[\\/](?:schemas|client-core)|executor[\\/]packages[\\/]protocol)[\\/](?:dist|src)[\\/]/
const bundleTreeshake = { moduleSideEffects: (id: string): boolean => !DEFINITION_ONLY_PACKAGES.test(id) }

const bundleOutput = {
  manualChunks: bundleChunk,
  // Combine small chunks while keeping the shell and conversation within their budgets.
  experimentalMinChunkSize: 6_144,
  chunkFileNames: 'admin-assets/[name]-[hash].js',
}

type FixtureSpec = {
  env: string
  inputs?: Record<string, string>
  optimizeDeps?: string[]
  sourceAlias?: boolean
}

// CI-only browser fixtures must be explicit preview inputs so they stay out of
// ordinary production bundles.
const E2E_FIXTURES: readonly FixtureSpec[] = [
  { env: 'NESSIE_T3_LOCAL_E2E_FIXTURE', optimizeDeps: ['e2e/t3-session-surface/local-session.html'], sourceAlias: true },
  { env: 'NESSIE_RELEASE_AUDIENCES_FIXTURE', optimizeDeps: ['e2e/release-audiences/index.html'], sourceAlias: true },
  { env: 'NESSIE_KELPIE_E2E_FIXTURE', optimizeDeps: ['e2e/kelpie/index.html'], sourceAlias: true },
  { env: 'NESSIE_CHAT_SURFACE_E2E_FIXTURE', optimizeDeps: ['index.html'], sourceAlias: true },
  { env: 'NESSIE_MEMBER_MANAGEMENT_E2E_FIXTURE', inputs: { memberManagement: 'e2e/member-management/index.html' }, optimizeDeps: ['e2e/member-management/index.html'], sourceAlias: true },
  {
    env: 'NESSIE_APP_CONNECT_SCOPE_E2E_FIXTURE',
    inputs: { appCatalogue: 'e2e/app-connect-scope/catalogue.html', appConnectScope: 'e2e/app-connect-scope/index.html' },
    sourceAlias: true,
  },
  { env: 'NESSIE_AGENT_PROPOSAL_CARD_E2E_FIXTURE', inputs: { agentProposalCard: 'e2e/agent-proposal-card/index.html' } },
  { env: 'NESSIE_AGENT_TRIGGERS_E2E_FIXTURE', inputs: { agentTriggers: 'e2e/agent-triggers/index.html' } },
  { env: 'NESSIE_LIVE_VERIFICATION_E2E_FIXTURE', inputs: { liveVerification: 'e2e/live-verification/index.html' }, optimizeDeps: ['e2e/live-verification/index.html'], sourceAlias: true },
  { env: 'NESSIE_CHANNEL_AGENT_CONTROLS_E2E_FIXTURE', inputs: { channelAgentControls: 'e2e/channel-agent-controls/index.html' } },
  { env: 'NESSIE_CHANNEL_DECISIONS_E2E_FIXTURE', inputs: { channelDecisions: 'e2e/channel-decisions/index.html' } },
  { env: 'NESSIE_EXECUTOR_LOCAL_MCP_E2E_FIXTURE', inputs: { executorLocalMcp: 'e2e/executor-local-mcp/index.html' } },
  { env: 'NESSIE_EXECUTOR_PAIRING_E2E_FIXTURE', inputs: { executorPairing: 'e2e/executor-pairing/index.html' } },
  { env: 'NESSIE_EXECUTION_ISSUER_E2E_FIXTURE', inputs: { executionIssuer: 'e2e/execution-issuer/index.html' } },
  { env: 'NESSIE_DEV_E2E_FIXTURE', optimizeDeps: ['e2e/dev/index.html', 'builderella.html'], sourceAlias: true },
  { env: 'NESSIE_DEV_WORK_E2E_FIXTURE', optimizeDeps: ['e2e/dev-work/index.html'], sourceAlias: true },
  { env: 'NESSIE_DEEP_TEST_E2E_FIXTURE', optimizeDeps: ['e2e/deep-test/index.html'], sourceAlias: true },
  { env: 'NESSIE_DEV_MODEL_PREFS_E2E_FIXTURE', optimizeDeps: ['e2e/dev-model-preferences/index.html'], sourceAlias: true },
  { env: 'NESSIE_AGENT_PAIRING_E2E_FIXTURE', sourceAlias: true },
  { env: 'NESSIE_EXECUTOR_DETAIL_E2E_FIXTURE', inputs: { executorDetail: 'e2e/executor-detail/index.html' } },
  { env: 'NESSIE_COMPUTERS_HOME_E2E_FIXTURE', inputs: { computersHome: 'e2e/computers-home/index.html' } },
  { env: 'NESSIE_TABLES_E2E_FIXTURE', inputs: { tables: 'e2e/tables/index.html' } },
  { env: 'NESSIE_EXECUTOR_RUN_LAUNCHER_E2E_FIXTURE', inputs: { executorRunLauncher: 'e2e/executor-run-launcher/index.html' } },
  { env: 'NESSIE_RUN_STOP_E2E_FIXTURE', inputs: { runStop: 'e2e/run-stop/index.html', runReactions: 'e2e/run-stop/reactions.html' } },
  { env: 'NESSIE_EXECUTOR_LEASE_E2E_FIXTURE', inputs: { executorLease: 'e2e/executor-lease/index.html' } },
  { env: 'NESSIE_EXECUTOR_CODING_SESSIONS_E2E_FIXTURE', inputs: { executorCodingSessions: 'e2e/executor-coding-sessions/index.html' } },
  { env: 'NESSIE_LOCAL_OLLAMA_AGENTS_E2E_FIXTURE', inputs: { localOllamaAgents: 'e2e/local-ollama-agents/index.html' }, optimizeDeps: ['e2e/local-ollama-agents/index.html'] },
  { env: 'NESSIE_VISIBILITY_AFFORDANCES_E2E_FIXTURE', inputs: { visibilityAffordances: 'e2e/visibility-affordances/index.html' } },
  { env: 'NESSIE_TASK_SETS_E2E_FIXTURE', inputs: { taskSets: 'e2e/task-sets/index.html' } },
  { env: 'NESSIE_TASK_DIALOG_E2E_FIXTURE', inputs: {
    taskDialog: 'e2e/task-dialog/index.html', taskDialogEpics: 'e2e/task-dialog/epics.html',
    createMenuPreview: 'e2e/create-menu-preview/index.html',
  } },
  { env: 'NESSIE_BOARD_LIST_E2E_FIXTURE', inputs: { boardList: 'e2e/board-list/index.html' } },
  { env: 'NESSIE_OVERLAY_LAYER_E2E_FIXTURE', inputs: { overlayLayer: 'e2e/overlay-layer/index.html' } },
  { env: 'NESSIE_POPOVER_DISMISS_E2E_FIXTURE', optimizeDeps: ['e2e/overlay-layer/outside-press.html'], sourceAlias: true },
  { env: 'NESSIE_TOOL_SCREENSHOTS_E2E_FIXTURE', inputs: { toolScreenshots: 'e2e/tool-screenshots/index.html' } },
  { env: 'NESSIE_RESEARCH_BRIEF_E2E_FIXTURE', inputs: { researchBrief: 'e2e/research-brief/index.html' }, optimizeDeps: ['e2e/research-brief/index.html'] },
  { env: 'NESSIE_THOUGHT_STEERING_E2E_FIXTURE', optimizeDeps: ['e2e/thought-steering/index.html'], sourceAlias: true },
  { env: 'NESSIE_MODEL_TIERS_E2E_FIXTURE', inputs: { modelTiers: 'e2e/model-tiers/index.html' } },
  { env: 'NESSIE_MODELS_HOME_E2E_FIXTURE', inputs: { modelsHome: 'e2e/models-home/index.html' } },
  { env: 'NESSIE_AGENT_SETUP_E2E_FIXTURE', inputs: { agentSetup: 'e2e/agent-setup/index.html' }, optimizeDeps: ['e2e/agent-setup/index.html'], sourceAlias: true },
  { env: 'NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE', inputs: { deepCrmTools: 'e2e/deepcrm-tools/index.html' } },
  { env: 'NESSIE_FINANCE_CARDS_E2E_FIXTURE', inputs: { financeCards: 'e2e/finance-cards/index.html', financeCardsConnect: 'e2e/finance-cards/connect.html' } },
  { env: 'NESSIE_TICKET_PUBLICATION_E2E_FIXTURE', inputs: { ticketPublication: 'e2e/ticket-publication/index.html' } },
  { env: 'NESSIE_AGENT_STORE_E2E_FIXTURE', inputs: { agentStore: 'e2e/agent-store/index.html' }, optimizeDeps: ['e2e/agent-store/index.html'], sourceAlias: true },
  { env: 'NESSIE_REPLY_BROADCAST_E2E_FIXTURE', inputs: { replyBroadcast: 'e2e/reply-broadcast/index.html' }, optimizeDeps: ['e2e/reply-broadcast/index.html'], sourceAlias: true },
  { env: 'NESSIE_UI_CATALOG_E2E_FIXTURE', inputs: { uiCatalog: 'e2e/ui-catalog/index.html' }, optimizeDeps: ['e2e/ui-catalog/index.html'], sourceAlias: true },
  { env: 'NESSIE_TOOL_FEEDBACK_E2E_FIXTURE', inputs: { toolFeedback: 'e2e/tool-feedback/index.html', toolFeedbackRouted: 'e2e/tool-feedback/routed.html' } },
  { env: 'NESSIE_WORKFLOW_DESIGNER_E2E_FIXTURE', sourceAlias: true, optimizeDeps: ['e2e/workflow-designer/index.html'], inputs: { workflowDesigner: 'e2e/workflow-designer/index.html' } },
  { env: 'NESSIE_CRM_PERSON_E2E_FIXTURE', sourceAlias: true },
  { env: 'NESSIE_FINANCE_LISTS_E2E_FIXTURE', sourceAlias: true, optimizeDeps: ['e2e/finance-journey/list-workspaces.html'] },
  { env: 'NESSIE_AGENT_EMAIL_E2E_FIXTURE', inputs: { agentEmail: 'e2e/agent-email/index.html' }, optimizeDeps: ['e2e/agent-email/index.html'], sourceAlias: true },
  { env: 'NESSIE_OUTBOX_E2E_FIXTURE', optimizeDeps: ['e2e/outbox/index.html'], sourceAlias: true },
  { env: 'NESSIE_EMAIL_MEDIA_E2E_FIXTURE', optimizeDeps: ['e2e/email-media/index.html'], sourceAlias: true },
  { env: 'NESSIE_EMAIL_SIGNATURES_E2E_FIXTURE', inputs: { emailSignatures: 'e2e/email-signatures/index.html' }, optimizeDeps: ['e2e/email-signatures/index.html'], sourceAlias: true },
  { env: 'NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE', optimizeDeps: ['e2e/attachment-viewer/index.html'], sourceAlias: true },
  { env: 'NESSIE_SHARED_DOCUMENT_E2E_FIXTURE', sourceAlias: true },
  { env: 'NESSIE_PLATFORM_SKILLS_E2E_FIXTURE', inputs: { platformSkills: 'e2e/platform-skills/index.html' },
    optimizeDeps: ['e2e/platform-skills/index.html'], sourceAlias: true },
  { env: 'NESSIE_NEWSLETTER_E2E_FIXTURE', inputs: { newsletter: 'e2e/newsletter/index.html' } },
]

const attachmentWorkbookDownloadFixturePlugin = () => ({
  name: 'attachment-workbook-download-fixture',
  configureServer(server: import('vite').ViteDevServer) {
    server.middlewares.use((request, response, next) => {
      const path = '/api/v1/knowledge/pages/10000000-0000-4000-8000-000000000020'
        + '/versions/10000000-0000-4000-8000-000000000022/workbook-progress/download'
      if (request.method !== 'GET' || request.url?.split('?')[0] !== path
        || request.headers.authorization !== 'Bearer attachment-viewer-fixture') return next()
      const referer = new URL(request.headers.referer ?? '/', 'http://fixture.invalid')
      const scene = referer.searchParams.get('scene')
      if (!referer.pathname.endsWith('/e2e/attachment-viewer/index.html')
        || !['download-pending', 'download-error'].includes(scene ?? '')) return next()
      const timer = setTimeout(() => {
        response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        response.end(JSON.stringify({
          error: { code: 'FIXTURE_DOWNLOAD_REFUSED', message: 'Fixture download refusal' },
        }))
      }, scene === 'download-pending' ? 10_000 : 0)
      response.once('close', () => clearTimeout(timer))
    })
  },
})

// Browser traffic may use the Vite `/api` proxy. An executor runs outside that
// browser, so it receives this direct API origin in its pairing invitation.
export const resolveExecutorApiPublicUrl = (
  env: Record<string, string | undefined>,
  port: string,
  development: boolean,
): string | undefined => env.NESSIE_API_PUBLIC_URL?.trim()
  || env.VITE_API_PUBLIC_URL?.trim()
  || env.VITE_API_BASE_URL?.trim()
  || (development ? `http://127.0.0.1:${port}` : undefined)

export default defineConfig(({ command, mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), '') }
  const executorApiPublicUrl = resolveExecutorApiPublicUrl(env, apiPort, command === 'serve')
  const uploadSourceMaps = command === 'build' && Boolean(env.SENTRY_AUTH_TOKEN)
  const activeFixtures = E2E_FIXTURES.filter((spec) => env[spec.env] === '1')
  const fixtureInputs: Record<string, string> = {}
  for (const spec of activeFixtures) {
    if (!spec.inputs) continue
    for (const [key, entry] of Object.entries(spec.inputs)) fixtureInputs[key] = resolve(__dirname, entry)
  }
  const optimizeEntries = [...new Set(activeFixtures.flatMap((spec) => spec.optimizeDeps ?? []))]
  const useSourceAliases = activeFixtures.some((spec) => spec.sourceAlias)

  return {
    json: { namedExports: false, stringify: true },
    define: {
      ...(command === 'build' ? { __SENTRY_DEBUG__: false, ...sentryDocumentDefines } : {}),
      ...(executorApiPublicUrl ? {
        'import.meta.env.VITE_API_PUBLIC_URL': JSON.stringify(executorApiPublicUrl),
        'import.meta.env.VITE_ADMIN_PUBLIC_URL': JSON.stringify(
          env.VITE_ADMIN_PUBLIC_URL || env.NESSIE_ADMIN_PUBLIC_URL || env.NESSIE_ADMIN_ORIGIN,
        ),
      } : {}),
    },
    plugins: [
      react(),
      tailwindcss(),
      localeAssets(resolve(__dirname)),
      ...(env.NESSIE_UI_CATALOG_E2E_FIXTURE === '1' ? [componentIndex(resolve(__dirname, 'src'))] : []),
      ...(command === 'build' ? adminBuildPlugins(env, uploadSourceMaps) : []),
      ...(env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE === '1' ? [attachmentWorkbookDownloadFixturePlugin()] : []),
    ],
    build: {
      sourcemap: uploadSourceMaps ? 'hidden' : false,
      manifest: true,
      assetsDir: 'admin-assets',
      rollupOptions: {
        output: bundleOutput,
        treeshake: bundleTreeshake,
        input: { app: resolve(__dirname, 'index.html'), builderella: resolve(__dirname, 'builderella.html'), ...fixtureInputs },
      },
    },
    ...(optimizeEntries.length > 0 ? { optimizeDeps: { entries: optimizeEntries } } : {}),
    resolve: {
      ...(useSourceAliases ? { alias: [
        ...schemasSourceAliases(),
        { find: '@nessie/spreadsheet/csv-parser', replacement: resolve(__dirname, '../packages/spreadsheet/src/csv-parser.ts') },
        { find: '@nessie/error-reporting/browser', replacement: resolve(__dirname, '../packages/error-reporting/src/browser.ts') },
        { find: '@nessie/client-core', replacement: resolve(__dirname, '../packages/client-core/src/index.ts') },
        { find: '@nessie/executor-protocol', replacement: resolve(__dirname, '../executor/packages/protocol/src') },
        { find: '@unlikeotherai/billing-statement-protocol',
          replacement: resolve(__dirname, '../packages/billing-statement-protocol/src/index.ts') },
        { find: '@nessie/screen-bar', replacement: resolve(__dirname, '../packages/screen-bar/src/index.ts') },
      ] } : {}),
      dedupe: ['react', 'react-dom'],
    },
    server: {
      // Retain Vite's default denials. Dated source entries include private notes.
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/release-notes/**'] },
      host: '0.0.0.0',
      port: adminPort,
      strictPort: true,
      proxy: apiProxy,
      warmup: { clientFiles: ['./src/main.tsx', './src/pages/ChannelsPage.tsx'] },
      allowedHosts: ['.localhost'],
      ...(env.NESSIE_CHAT_SURFACE_E2E_FIXTURE === '1' ? { hmr: false as const } : {}),
      watch: { usePolling: true, interval: 150 },
    },
    preview: {
      host: '0.0.0.0',
      port: adminPort,
      strictPort: true,
      proxy: apiProxy,
    },
  }
})

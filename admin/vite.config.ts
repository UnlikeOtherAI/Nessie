import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { componentIndex } from './vite.component-index'
import { adminBuildPlugins, sentryDocumentDefines } from './vite.build-plugins'

// Both ports come from the one resolver the `predev` guard and the browser
// harnesses read, so a worktree that takes its own pair moves the server, the
// `/api` proxy and the executor's pairing origin together. Hardcoding either
// here is what made a second checkout unable to run the app at all.
import { resolveAdminPort, resolveApiPort } from '../scripts/dev-ports.mjs'

const apiPort = String(resolveApiPort())
const adminPort = resolveAdminPort()

// The isolated fixtures read @nessie/schemas from source. Each entry of its
// export map becomes an alias to that entry's source file, longest first, so
// a subpath import (`@nessie/schemas/team-interface`) reaches its own file
// rather than being rewritten under the bare name's `src/index.ts`. Vite takes
// the first alias that matches. Read only when a fixture asks, so no other
// build depends on it.
const schemasSourceAliases = () => {
  const root = resolve(__dirname, '../packages/schemas')
  const exportsMap = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).exports as
    Record<string, { types: string }>
  return Object.entries(exportsMap)
    .map(([subpath, target]) => ({ find: `@nessie/schemas${subpath.slice(1)}`, replacement: resolve(root, target.types) }))
    .sort((left, right) => right.find.length - left.find.length)
}

const apiProxy = {
  '/api': {
    target: `http://127.0.0.1:${apiPort}`,
    changeOrigin: true,
    ws: true,
  },
}

// The libraries every screen boots on ship as one `vendor` chunk. It changes
// only when these packages change (or the admin starts using another part of
// them), so an ordinary merge leaves it cached in every browser.
const VENDOR_PACKAGES = new Set([
  'react', 'react-dom', 'scheduler',
  'react-router', 'react-router-dom', 'cookie', 'set-cookie-parser',
  '@tanstack/react-query', '@tanstack/query-core',
  'i18next', 'react-i18next', 'html-parse-stringify', 'void-elements', 'use-sync-external-store',
  'zod',
])
const PACKAGE_NAME = /.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/

const vendorChunk = (id: string): 'vendor' | undefined => {
  // Rollup's CommonJS interop helpers are shared by React and every other
  // CommonJS package; keeping them here stops the vendor chunk importing the entry.
  if (id.startsWith('\0commonjsHelpers')) return 'vendor'
  const name = PACKAGE_NAME.exec(id)?.[1]?.replace('\\', '/')
  return name && VENDOR_PACKAGES.has(name) ? 'vendor' : undefined
}

// Each language's catalog is its own lazy chunk (src/i18n/catalogs.ts); name
// it after its language so a network log says which one a browser fetched.
const LOCALE_CATALOG = /[\\/]i18n[\\/]locales[\\/]([^\\/]+)[\\/]catalog\.ts$/
const LOCALE_NAMESPACE = /[\\/]i18n[\\/]locales[\\/]([^\\/]+)[\\/]([^\\/]+)\.json$/

type ModuleInfoLookup = { getModuleInfo: (id: string) => { importers: readonly string[] } | null }

// A few helpers import an en-GB namespace directly as default copy. Left to
// Rollup, those JSON modules land in the entry chunk and the en-GB catalog
// chunk imports the entry — which is still awaiting that very catalog in
// main.tsx's top-level await, so the page never renders. Each such namespace
// gets a chunk of its own that both import instead, so a helper on a lazy
// screen still loads its copy only with that screen.
// scripts/check-bundle-budget.mjs fails the build if a locale chunk imports the entry again.
const bundleChunk = (id: string, { getModuleInfo }: ModuleInfoLookup): string | undefined => {
  const [, locale, namespace] = LOCALE_NAMESPACE.exec(id) ?? []
  if (namespace && getModuleInfo(id)?.importers.some((importer) => !LOCALE_CATALOG.test(importer))) {
    return `i18n-${locale}-${namespace}`
  }
  return vendorChunk(id)
}

// The entry imports the `@nessie/schemas`, `@nessie/executor-protocol` and
// `@nessie/client-core` barrels, and Rollup keeps every module a barrel
// re-exports, in the entry, unless it knows the module has no side effects.
// These three packages are definitions only: no module of theirs registers,
// patches or configures anything when it is imported, nor is one imported for
// that. Saying so lets a module ride in the chunks that use it, so the entry
// keeps only what the shell reads itself.
//
// A module that gains an import-time effect another module relies on (a
// registry filled at import, a global zod setting, a polyfill) must be
// excluded here by path, with the reason beside it. Without that the build
// drops it wherever nothing reads one of its exports.
const DEFINITION_ONLY_PACKAGES =
  /[\\/](?:packages[\\/](?:schemas|client-core)|executor[\\/]packages[\\/]protocol)[\\/](?:dist|src)[\\/]/
const bundleTreeshake = { moduleSideEffects: (id: string): boolean => !DEFINITION_ONLY_PACKAGES.test(id) }

const bundleOutput = {
  manualChunks: bundleChunk,
  chunkFileNames: ({ facadeModuleId }: { facadeModuleId: string | null }) => {
    const locale = facadeModuleId ? LOCALE_CATALOG.exec(facadeModuleId)?.[1] : undefined
    return `admin-assets/${locale ? `locale-${locale}` : '[name]'}-[hash].js`
  },
}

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
  const chatSurfaceFixture = env.NESSIE_CHAT_SURFACE_E2E_FIXTURE === '1'
  const includeMemberManagementFixture = env.NESSIE_MEMBER_MANAGEMENT_E2E_FIXTURE === '1'
  const includeAppConnectScopeFixture = env.NESSIE_APP_CONNECT_SCOPE_E2E_FIXTURE === '1'
  const includeAgentProposalCardFixture = env.NESSIE_AGENT_PROPOSAL_CARD_E2E_FIXTURE === '1'
  const includeAgentTriggersFixture = env.NESSIE_AGENT_TRIGGERS_E2E_FIXTURE === '1'
  const includeChannelAgentControlsFixture =
    env.NESSIE_CHANNEL_AGENT_CONTROLS_E2E_FIXTURE === '1'
  const includeChannelDecisionsFixture = env.NESSIE_CHANNEL_DECISIONS_E2E_FIXTURE === '1'
  const includeExecutorLocalMcpFixture = env.NESSIE_EXECUTOR_LOCAL_MCP_E2E_FIXTURE === '1'
  const includeExecutorPairingFixture = env.NESSIE_EXECUTOR_PAIRING_E2E_FIXTURE === '1'
  const includeExecutionIssuerFixture = env.NESSIE_EXECUTION_ISSUER_E2E_FIXTURE === '1'
  const includeAgentPairingFixture = env.NESSIE_AGENT_PAIRING_E2E_FIXTURE === '1'
  const includeExecutorDetailFixture = env.NESSIE_EXECUTOR_DETAIL_E2E_FIXTURE === '1'
  const includeComputersHomeFixture = env.NESSIE_COMPUTERS_HOME_E2E_FIXTURE === '1'
  const includeTablesFixture = env.NESSIE_TABLES_E2E_FIXTURE === '1'
  const includeExecutorRunLauncherFixture =
    env.NESSIE_EXECUTOR_RUN_LAUNCHER_E2E_FIXTURE === '1'
  const includeRunStopFixture = env.NESSIE_RUN_STOP_E2E_FIXTURE === '1'
  const includeExecutorLeaseFixture = env.NESSIE_EXECUTOR_LEASE_E2E_FIXTURE === '1'
  const includeExecutorCodingSessionsFixture =
    env.NESSIE_EXECUTOR_CODING_SESSIONS_E2E_FIXTURE === '1'
  const includeLocalOllamaAgentsFixture = env.NESSIE_LOCAL_OLLAMA_AGENTS_E2E_FIXTURE === '1'
  const includeVisibilityAffordancesFixture =
    env.NESSIE_VISIBILITY_AFFORDANCES_E2E_FIXTURE === '1'
  const includeTaskSetsFixture = env.NESSIE_TASK_SETS_E2E_FIXTURE === '1'
  const includeTaskDialogFixture = env.NESSIE_TASK_DIALOG_E2E_FIXTURE === '1'
  const includeBoardListFixture = env.NESSIE_BOARD_LIST_E2E_FIXTURE === '1'
  const includeOverlayLayerFixture = env.NESSIE_OVERLAY_LAYER_E2E_FIXTURE === '1'
  const includePopoverDismissFixture = env.NESSIE_POPOVER_DISMISS_E2E_FIXTURE === '1'
  const includeToolScreenshotsFixture = env.NESSIE_TOOL_SCREENSHOTS_E2E_FIXTURE === '1'
  const includeResearchBriefFixture = env.NESSIE_RESEARCH_BRIEF_E2E_FIXTURE === '1'
  const includeModelTiersFixture = env.NESSIE_MODEL_TIERS_E2E_FIXTURE === '1'
  const includeModelsHomeFixture = env.NESSIE_MODELS_HOME_E2E_FIXTURE === '1'
  const includeAgentSetupFixture = env.NESSIE_AGENT_SETUP_E2E_FIXTURE === '1'
  const includeDeepCrmToolsFixture = env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE === '1'
  const includeFinanceCardsFixture = env.NESSIE_FINANCE_CARDS_E2E_FIXTURE === '1'
  const includeTicketPublicationFixture = env.NESSIE_TICKET_PUBLICATION_E2E_FIXTURE === '1'
  const includeAgentStoreFixture = env.NESSIE_AGENT_STORE_E2E_FIXTURE === '1'
  const includeReplyBroadcastFixture = env.NESSIE_REPLY_BROADCAST_E2E_FIXTURE === '1'
  const includeUiCatalogFixture = env.NESSIE_UI_CATALOG_E2E_FIXTURE === '1'
  const includeToolFeedbackFixture = env.NESSIE_TOOL_FEEDBACK_E2E_FIXTURE === '1'
  const includeWorkflowDesignerFixture = env.NESSIE_WORKFLOW_DESIGNER_E2E_FIXTURE === '1'
  const includeCrmPersonFixture = process.env.NESSIE_CRM_PERSON_E2E_FIXTURE === '1'
  const includeAgentEmailFixture = env.NESSIE_AGENT_EMAIL_E2E_FIXTURE === '1'
  const includeOutboxFixture = env.NESSIE_OUTBOX_E2E_FIXTURE === '1'
  const includeEmailMediaFixture = env.NESSIE_EMAIL_MEDIA_E2E_FIXTURE === '1'
  const includeEmailSignaturesFixture = env.NESSIE_EMAIL_SIGNATURES_E2E_FIXTURE === '1'
  const includeAttachmentViewerFixture = env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE === '1'
  const includeSharedDocumentFixture = env.NESSIE_SHARED_DOCUMENT_E2E_FIXTURE === '1'
  const includePlatformSkillsFixture = env.NESSIE_PLATFORM_SKILLS_E2E_FIXTURE === '1'
  const includeNewsletterFixture = env.NESSIE_NEWSLETTER_E2E_FIXTURE === '1'

  return {
    // The admin reads JSON assets as data. Keep each catalogue in one string so
    // Rollup can render source maps without tracking an export per translation key.
    json: { namedExports: false, stringify: true },
    define: {
      // SDK diagnostics are optional production code; error capture stays enabled.
      ...(command === 'build' ? { __SENTRY_DEBUG__: false, ...sentryDocumentDefines } : {}),
      ...(executorApiPublicUrl ? {
        'import.meta.env.VITE_API_PUBLIC_URL': JSON.stringify(executorApiPublicUrl),
        'import.meta.env.VITE_ADMIN_PUBLIC_URL': JSON.stringify(
          env.VITE_ADMIN_PUBLIC_URL || env.NESSIE_ADMIN_PUBLIC_URL || env.NESSIE_ADMIN_ORIGIN,
        ),
      } : {}),
    },
  plugins: [react(), tailwindcss(), ...(includeUiCatalogFixture ? [componentIndex(resolve(__dirname, 'src'))] : []), ...(command === 'build' ? adminBuildPlugins(env, uploadSourceMaps) : []),
    ...(includeAttachmentViewerFixture ? [{
    name: 'attachment-workbook-download-fixture',
    configureServer(server: import('vite').ViteDevServer) {
      server.middlewares.use((request, response, next) => {
        const path = '/api/knowledge-base/pages/10000000-0000-4000-8000-000000000020'
          + '/versions/10000000-0000-4000-8000-000000000022/workbook-progress/download'
        if (request.method !== 'GET' || request.url?.split('?')[0] !== path
          || request.headers.authorization !== 'Bearer attachment-viewer-fixture') return next()
        const referer = new URL(request.headers.referer ?? '/', 'http://fixture.invalid')
        const scene = referer.searchParams.get('scene')
        if (!referer.pathname.endsWith('/e2e/attachment-viewer/index.html')
          || !['download-pending', 'download-error'].includes(scene ?? '')) return next()
        const timer = setTimeout(() => {
          response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          response.end(JSON.stringify({ error: {
            code: 'FIXTURE_DOWNLOAD_REFUSED', message: 'Fixture download refusal',
          } }))
        }, scene === 'download-pending' ? 10_000 : 0)
        response.once('close', () => clearTimeout(timer))
      })
    },
  }] : [])],
  build: {
    sourcemap: uploadSourceMaps ? 'hidden' : false,
    manifest: true,
    assetsDir: 'admin-assets',
    rollupOptions: { output: bundleOutput, treeshake: bundleTreeshake },
  },
  ...(includePopoverDismissFixture ? { optimizeDeps: { entries: ['e2e/overlay-layer/outside-press.html'] } } : {}),
  ...(includeAgentEmailFixture ? { optimizeDeps: { entries: ['e2e/agent-email/index.html'] } } : {}),
  ...(includeOutboxFixture || includeEmailMediaFixture ? {
    optimizeDeps: { entries: [includeEmailMediaFixture ? 'e2e/email-media/index.html' : 'e2e/outbox/index.html'] },
  } : {}),
  ...(includeEmailSignaturesFixture ? { optimizeDeps: { entries: ['e2e/email-signatures/index.html'] } } : {}),
  ...(includeUiCatalogFixture ? { optimizeDeps: { entries: ['e2e/ui-catalog/index.html'] } } : {}),
  ...(chatSurfaceFixture ? { optimizeDeps: { entries: ['index.html'] } } : {}),
  ...(includeResearchBriefFixture ? { optimizeDeps: { entries: ['e2e/research-brief/index.html'] } } : {}),
  ...(env.NESSIE_THOUGHT_STEERING_E2E_FIXTURE === '1'
    ? { optimizeDeps: { entries: ['e2e/thought-steering/index.html'] } } : {}),
  ...(includeLocalOllamaAgentsFixture ? { optimizeDeps: { entries: ['e2e/local-ollama-agents/index.html'] } } : {}),
  ...(includeReplyBroadcastFixture ? { optimizeDeps: { entries: ['e2e/reply-broadcast/index.html'] } } : {}),
  ...(includeAgentSetupFixture || includeAgentStoreFixture ? { optimizeDeps: { entries: [
    ...(includeAgentSetupFixture ? ['e2e/agent-setup/index.html'] : []),
    ...(includeAgentStoreFixture ? ['e2e/agent-store/index.html'] : []),
  ] } } : {}),
  ...(includeAttachmentViewerFixture ? { optimizeDeps: { entries: ['e2e/attachment-viewer/index.html'] } } : {}),
  // CI-only browser fixtures must be explicit preview inputs. Their flags keep
  // them out of ordinary production bundles.
  ...(includeMemberManagementFixture
    || includeAppConnectScopeFixture
    || includeAgentProposalCardFixture
    || includeAgentTriggersFixture
    || includeChannelAgentControlsFixture
    || includeChannelDecisionsFixture
    || includeVisibilityAffordancesFixture
    || includeTaskSetsFixture
    || includeTaskDialogFixture
    || includeBoardListFixture
    || includeOverlayLayerFixture
    || includeToolScreenshotsFixture
    || includeResearchBriefFixture
    || includeModelTiersFixture
    || includeDeepCrmToolsFixture
    || includeFinanceCardsFixture
    || includeTicketPublicationFixture
    || includeAgentStoreFixture
    || includeAgentSetupFixture
    || includeReplyBroadcastFixture
    || includeUiCatalogFixture
    || includeToolFeedbackFixture
    || includeWorkflowDesignerFixture
    || includePlatformSkillsFixture
    || includeAgentEmailFixture
    || includeEmailSignaturesFixture
    || includeExecutorLocalMcpFixture
    || includeExecutorPairingFixture
    || includeExecutionIssuerFixture
    || includeExecutorDetailFixture
    || includeComputersHomeFixture
    || includeTablesFixture
    || includeExecutorRunLauncherFixture
    || includeRunStopFixture
    || includeExecutorLeaseFixture
    || includeExecutorCodingSessionsFixture
    || includeNewsletterFixture
    || includeLocalOllamaAgentsFixture ? {
    build: {
      manifest: true,
      assetsDir: 'admin-assets',
      rollupOptions: {
        output: bundleOutput,
        treeshake: bundleTreeshake,
        input: {
          app: resolve(__dirname, 'index.html'),
          ...(includeMemberManagementFixture ? {
            memberManagement: resolve(__dirname, 'e2e/member-management/index.html'),
          } : {}),
          ...(includeAppConnectScopeFixture ? {
            appConnectScope: resolve(__dirname, 'e2e/app-connect-scope/index.html'),
          } : {}),
          ...(includeAgentProposalCardFixture ? {
            agentProposalCard: resolve(__dirname, 'e2e/agent-proposal-card/index.html'),
          } : {}),
          ...(includeAgentTriggersFixture ? {
            agentTriggers: resolve(__dirname, 'e2e/agent-triggers/index.html'),
          } : {}),
          ...(includeChannelAgentControlsFixture ? {
            channelAgentControls: resolve(__dirname, 'e2e/channel-agent-controls/index.html'),
          } : {}),
          ...(includeChannelDecisionsFixture ? {
            channelDecisions: resolve(__dirname, 'e2e/channel-decisions/index.html'),
          } : {}),
          ...(includeVisibilityAffordancesFixture ? {
            visibilityAffordances: resolve(__dirname, 'e2e/visibility-affordances/index.html'),
          } : {}),
          ...(includeTaskSetsFixture ? {
            taskSets: resolve(__dirname, 'e2e/task-sets/index.html'),
          } : {}),
          ...(includeTaskDialogFixture ? {
            taskDialog: resolve(__dirname, 'e2e/task-dialog/index.html'),
            taskDialogEpics: resolve(__dirname, 'e2e/task-dialog/epics.html'),
          } : {}),
          ...(includeBoardListFixture ? {
            boardList: resolve(__dirname, 'e2e/board-list/index.html'),
          } : {}),
          ...(includeOverlayLayerFixture ? {
            overlayLayer: resolve(__dirname, 'e2e/overlay-layer/index.html'),
          } : {}),
          ...(includeToolScreenshotsFixture ? {
            toolScreenshots: resolve(__dirname, 'e2e/tool-screenshots/index.html'),
          } : {}),
          ...(includeResearchBriefFixture ? {
            researchBrief: resolve(__dirname, 'e2e/research-brief/index.html'),
          } : {}),
          ...(includeModelTiersFixture ? {
            modelTiers: resolve(__dirname, 'e2e/model-tiers/index.html'),
          } : {}),
          ...(includeModelsHomeFixture ? {
            modelsHome: resolve(__dirname, 'e2e/models-home/index.html'),
          } : {}),
          ...(includeAgentSetupFixture ? {
            agentSetup: resolve(__dirname, 'e2e/agent-setup/index.html'),
          } : {}),
          ...(includeDeepCrmToolsFixture ? {
            deepCrmTools: resolve(__dirname, 'e2e/deepcrm-tools/index.html'),
          } : {}),
          ...(includeFinanceCardsFixture ? {
            financeCards: resolve(__dirname, 'e2e/finance-cards/index.html'),
            financeCardsConnect: resolve(__dirname, 'e2e/finance-cards/connect.html'),
          } : {}),
          ...(includeTicketPublicationFixture ? {
            ticketPublication: resolve(__dirname, 'e2e/ticket-publication/index.html'),
          } : {}),
          ...(includeAgentStoreFixture ? {
            agentStore: resolve(__dirname, 'e2e/agent-store/index.html'),
          } : {}),
          ...(includeReplyBroadcastFixture ? {
            replyBroadcast: resolve(__dirname, 'e2e/reply-broadcast/index.html'),
          } : {}),
          ...(includeUiCatalogFixture ? {
            uiCatalog: resolve(__dirname, 'e2e/ui-catalog/index.html'),
          } : {}),
          ...(includeToolFeedbackFixture ? {
            toolFeedback: resolve(__dirname, 'e2e/tool-feedback/index.html'),
            toolFeedbackRouted: resolve(__dirname, 'e2e/tool-feedback/routed.html'),
          } : {}),
          ...(includeWorkflowDesignerFixture ? {
            workflowDesigner: resolve(__dirname, 'e2e/workflow-designer/index.html'),
          } : {}),
          ...(includeAgentEmailFixture ? {
            agentEmail: resolve(__dirname, 'e2e/agent-email/index.html'),
          } : {}),
          ...(includeEmailSignaturesFixture ? {
            emailSignatures: resolve(__dirname, 'e2e/email-signatures/index.html'),
          } : {}),
          ...(includePlatformSkillsFixture ? {
            platformSkills: resolve(__dirname, 'e2e/platform-skills/index.html'),
          } : {}),
          ...(includeExecutorLocalMcpFixture ? {
            executorLocalMcp: resolve(__dirname, 'e2e/executor-local-mcp/index.html'),
          } : {}),
          ...(includeExecutorPairingFixture ? {
            executorPairing: resolve(__dirname, 'e2e/executor-pairing/index.html'),
          } : {}),
          ...(includeExecutionIssuerFixture ? {
            executionIssuer: resolve(__dirname, 'e2e/execution-issuer/index.html'),
          } : {}),
          ...(includeExecutorDetailFixture ? {
            executorDetail: resolve(__dirname, 'e2e/executor-detail/index.html'),
          } : {}),
          ...(includeComputersHomeFixture ? {
            computersHome: resolve(__dirname, 'e2e/computers-home/index.html'),
          } : {}),
          ...(includeTablesFixture ? {
            tables: resolve(__dirname, 'e2e/tables/index.html'),
          } : {}),
          ...(includeNewsletterFixture ? {
            newsletter: resolve(__dirname, 'e2e/newsletter/index.html'),
          } : {}),
          ...(includeExecutorRunLauncherFixture ? {
            executorRunLauncher: resolve(__dirname, 'e2e/executor-run-launcher/index.html'),
          } : {}),
          ...(includeRunStopFixture ? {
            runStop: resolve(__dirname, 'e2e/run-stop/index.html'),
            runReactions: resolve(__dirname, 'e2e/run-stop/reactions.html'),
          } : {}),
          ...(includeExecutorLeaseFixture ? {
            executorLease: resolve(__dirname, 'e2e/executor-lease/index.html'),
          } : {}),
          ...(includeExecutorCodingSessionsFixture ? {
            executorCodingSessions: resolve(__dirname, 'e2e/executor-coding-sessions/index.html'),
          } : {}),
          ...(includeLocalOllamaAgentsFixture ? {
            localOllamaAgents: resolve(__dirname, 'e2e/local-ollama-agents/index.html'),
          } : {}),
        },
      },
    },
  } : {}),
  resolve: {
    // These isolated fixtures read workspace sources without production builds.
    ...(includeEmailMediaFixture || includeOutboxFixture || includeAgentEmailFixture || includeAttachmentViewerFixture
      || includeSharedDocumentFixture || includeEmailSignaturesFixture || chatSurfaceFixture
      || includeUiCatalogFixture || includeReplyBroadcastFixture || includePopoverDismissFixture
      || includeAgentPairingFixture || includeAgentSetupFixture || includeAppConnectScopeFixture
      || includeAgentStoreFixture || includeCrmPersonFixture ? { alias: [
      ...schemasSourceAliases(),
      { find: '@nessie/client-core', replacement: resolve(__dirname, '../packages/client-core/src/index.ts') },
      { find: '@nessie/executor-protocol', replacement: resolve(__dirname, '../executor/packages/protocol/src') },
      { find: '@unlikeotherai/billing-statement-protocol',
        replacement: resolve(__dirname, '../packages/billing-statement-protocol/src/index.ts') },
      { find: '@nessie/screen-bar', replacement: resolve(__dirname, '../packages/screen-bar/src/index.ts') },
    ] } : {}),
    dedupe: ['react', 'react-dom'],
  },
  server: {
    host: '0.0.0.0',
    port: adminPort,
    // Still strict: a silent hop to the next free port is how a browser ends
    // up on one worktree's admin while the proxy talks to another's API. The
    // port is configurable now, so strictness costs nothing.
    strictPort: true,
    proxy: apiProxy,
    // The conversation screen is lazy, so a cold dev server would compile it only
    // once the browser asked, after the shell. Most sessions land on it, so it is
    // compiled with the shell when the server starts (docs/standards/admin/first-load.md).
    warmup: { clientFiles: ['./src/main.tsx', './src/pages/ChannelsPage.tsx'] },
    // Team hostnames in dev. Vite refuses a Host header it does not recognise,
    // and team hosts are created by people rather than listed in config, so the
    // whole `.localhost` tree is allowed rather than enumerated: opening
    // `http://design.acme.localhost:5455` then exercises the same host-mode
    // path production uses. Chrome and Firefox resolve `*.localhost` to
    // loopback on their own; Safari does not, and needs an /etc/hosts entry.
    allowedHosts: ['.localhost'],
    // The repo lives under /System/Volumes/Data/.internal/… (a macOS data-volume
    // firmlink path) where fsevents does not deliver change events, so Vite's
    // native watcher never fires and HMR appears dead. Poll instead so every
    // source edit reliably triggers an HMR update.
    ...(chatSurfaceFixture ? { hmr: false as const } : {}),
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

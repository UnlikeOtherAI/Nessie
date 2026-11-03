import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Both ports come from the one resolver the `predev` guard and the browser
// harnesses read, so a worktree that takes its own pair moves the server, the
// `/api` proxy and the executor's pairing origin together. Hardcoding either
// here is what made a second checkout unable to run the app at all.
import { resolveAdminPort, resolveApiPort } from '../scripts/dev-ports.mjs'

const apiPort = String(resolveApiPort())
const adminPort = resolveAdminPort()

const apiProxy = {
  '/api': {
    target: `http://127.0.0.1:${apiPort}`,
    changeOrigin: true,
    ws: true,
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

// Third-party code the first screen needs is split off the entry into vendor
// chunks whose hashes survive an app-only deploy. Only a module already
// statically reachable from an entry is assigned: forcing a route-only module
// (an editor, the email builder) into a chunk the entry imports would make it
// eager. Route-only dependencies keep Rollup's own per-route chunks.
//
// `vendor-react` holds React, routing, queries and i18next with their own
// dependencies, so it imports nothing from `vendor` and the two never cycle.
const REACT_VENDOR_PACKAGES = [
  'react', 'react-dom', 'scheduler', 'react-router', 'cookie', 'set-cookie-parser',
  '@tanstack/react-query', '@tanstack/query-core', 'i18next', 'react-i18next',
  'html-parse-stringify', 'void-elements', 'use-sync-external-store',
]
const REACT_VENDOR = new RegExp(`[\\\\/]node_modules[\\\\/](${REACT_VENDOR_PACKAGES
  .map((name) => name.replace('/', '[\\\\/]')).join('|')})[\\\\/]`)
const NODE_MODULES = /[\\/]node_modules[\\/]/
const LOCALE_SOURCE = /[\\/]src[\\/]i18n[\\/]locales[\\/]/
type ChunkMeta = {
  getModuleIds: () => IterableIterator<string>
  getModuleInfo: (id: string) => { isEntry: boolean; importedIds: readonly string[] } | null
}

export const createChunkGroups = () => {
  // Every module an entry loads through static imports alone, walked once per
  // build: the whole module graph is known by the time chunks are assigned.
  let eager: Set<string> | null = null
  const eagerModules = (meta: ChunkMeta): Set<string> => {
    if (eager) return eager
    const found = new Set<string>()
    const pending = [...meta.getModuleIds()].filter((id) => meta.getModuleInfo(id)?.isEntry)
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (found.has(id)) continue
      found.add(id)
      pending.push(...meta.getModuleInfo(id)?.importedIds ?? [])
    }
    eager = found
    return found
  }
  return (id: string, meta: ChunkMeta): string | undefined => {
    // Stylesheets stay with the entry so the cascade keeps its import order.
    if (/\.css(\?|$)/.test(id) || !eagerModules(meta).has(id)) return undefined
    // The few British English namespaces that non-component helpers import as
    // fallback text get a leaf chunk of their own. Left in the entry, they make
    // the en-GB catalogue chunk import the entry, whose top-level await for that
    // very catalogue then never resolves: the page stays blank.
    if (LOCALE_SOURCE.test(id)) return 'locale-fallbacks'
    if (!NODE_MODULES.test(id)) return undefined
    return REACT_VENDOR.test(id) ? 'vendor-react' : 'vendor'
  }
}

export default defineConfig(({ command, mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), '') }
  const executorApiPublicUrl = resolveExecutorApiPublicUrl(env, apiPort, command === 'serve')
  const includeMemberManagementFixture = env.NESSIE_MEMBER_MANAGEMENT_E2E_FIXTURE === '1'
  const includeAppConnectScopeFixture = env.NESSIE_APP_CONNECT_SCOPE_E2E_FIXTURE === '1'
  const includeAgentProposalCardFixture = env.NESSIE_AGENT_PROPOSAL_CARD_E2E_FIXTURE === '1'
  const includeAgentTriggersFixture = env.NESSIE_AGENT_TRIGGERS_E2E_FIXTURE === '1'
  const includeChannelAgentControlsFixture =
    env.NESSIE_CHANNEL_AGENT_CONTROLS_E2E_FIXTURE === '1'
  const includeChannelDecisionsFixture = env.NESSIE_CHANNEL_DECISIONS_E2E_FIXTURE === '1'
  const includeExecutorLocalMcpFixture = env.NESSIE_EXECUTOR_LOCAL_MCP_E2E_FIXTURE === '1'
  const includeExecutorPairingFixture = env.NESSIE_EXECUTOR_PAIRING_E2E_FIXTURE === '1'
  const includeExecutorDetailFixture = env.NESSIE_EXECUTOR_DETAIL_E2E_FIXTURE === '1'
  const includeComputersHomeFixture = env.NESSIE_COMPUTERS_HOME_E2E_FIXTURE === '1'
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
  const includeAgentEmailFixture = env.NESSIE_AGENT_EMAIL_E2E_FIXTURE === '1'
  const includeEmailSignaturesFixture = env.NESSIE_EMAIL_SIGNATURES_E2E_FIXTURE === '1'
  const includeAttachmentViewerFixture = env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE === '1'
  const includePlatformSkillsFixture = env.NESSIE_PLATFORM_SKILLS_E2E_FIXTURE === '1'
  const includeNewsletterFixture = env.NESSIE_NEWSLETTER_E2E_FIXTURE === '1'

  return {
    ...(executorApiPublicUrl ? {
      define: {
        'import.meta.env.VITE_API_PUBLIC_URL': JSON.stringify(executorApiPublicUrl),
        'import.meta.env.VITE_ADMIN_PUBLIC_URL': JSON.stringify(
          env.VITE_ADMIN_PUBLIC_URL || env.NESSIE_ADMIN_PUBLIC_URL || env.NESSIE_ADMIN_ORIGIN,
        ),
      },
    } : {}),
  plugins: [react(), tailwindcss(), ...(includeAttachmentViewerFixture ? [{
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
  build: { assetsDir: 'admin-assets', rollupOptions: { output: { manualChunks: createChunkGroups() } } },
  ...(includeAgentEmailFixture ? { optimizeDeps: { entries: ['e2e/agent-email/index.html'] } } : {}),
  ...(includeEmailSignaturesFixture ? { optimizeDeps: { entries: ['e2e/email-signatures/index.html'] } } : {}),
  ...(includeUiCatalogFixture ? { optimizeDeps: { entries: ['e2e/ui-catalog/index.html'] } } : {}),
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
    || includeExecutorDetailFixture
    || includeComputersHomeFixture
    || includeExecutorRunLauncherFixture
    || includeRunStopFixture
    || includeExecutorLeaseFixture
    || includeExecutorCodingSessionsFixture
    || includeNewsletterFixture
    || includeLocalOllamaAgentsFixture ? {
    build: {
      assetsDir: 'admin-assets',
      rollupOptions: {
        output: { manualChunks: createChunkGroups() },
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
          ...(includeExecutorDetailFixture ? {
            executorDetail: resolve(__dirname, 'e2e/executor-detail/index.html'),
          } : {}),
          ...(includeComputersHomeFixture ? {
            computersHome: resolve(__dirname, 'e2e/computers-home/index.html'),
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
    ...(includeAgentEmailFixture || includeAttachmentViewerFixture || includeEmailSignaturesFixture
      || includeUiCatalogFixture || includeReplyBroadcastFixture
      || includeAgentSetupFixture || includeAgentStoreFixture ? { alias: {
      '@nessie/client-core': resolve(__dirname, '../packages/client-core/src/index.ts'),
      '@nessie/schemas': resolve(__dirname, '../packages/schemas/src/index.ts'),
      '@unlikeotherai/billing-statement-protocol': resolve(__dirname, '../packages/billing-statement-protocol/src/index.ts'),
      '@nessie/screen-bar': resolve(__dirname, '../packages/screen-bar/src/index.ts'),
    } } : {}),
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

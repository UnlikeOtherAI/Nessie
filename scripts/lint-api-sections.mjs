#!/usr/bin/env node

// API section boundary gate (docs/standards/api-modular-architecture.md §5.1).
//
// Enforces four invariants so every migrated section under `api/src/sections/`
// stays independently extractable into its own server:
// 1. Inside `api/src/sections/<section>/`, relative imports may target only:
//    - the same section (`api/src/sections/<section>/*`),
//    - the shared platform core (`api/src/platform/*`),
//    - another section's explicit public facade (`api/src/sections/<other>/public`),
//    - or an allowlisted legacy edge documented below (shrinking list).
// 2. Outside `api/src/sections/<section>/`, relative imports into a section may
//    target only `index` or `public` — never its internal routes, services, or
//    contracts.
// 3. Route modules under `api/src/sections/*/routes/**` must validate inputs
//    with Zod (`parseRequest` / `parseInput`) rather than raw `request.params as`,
//    `request.query as`, or `request.body as` casts.
// 4. Route modules under `api/src/sections/*/routes/**` must declare relative
//    paths only — never hardcoded `/api/...` URLs (prefix `/api/v1/<section>`
//    is owned by `defineApiSection`).

import fs from 'node:fs'
import path from 'node:path'

const API_SRC_ROOT = 'api/src'
const SECTIONS_ROOT = 'api/src/sections'

// Shrinking allowlist for edges from a migrated section into an unmigrated
// legacy file that will move when its owning section migrates. Delete every
// entry the moment the target section moves under `api/src/sections/`.
const LEGACY_SECTION_ALLOWLIST = new Map([
  [
    'api/src/sections/identity/routes/account-grant-write.ts -> api/src/routes/mcp/shared',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/routes/auth-login.ts -> api/src/services/integrations',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/services/uoa-team-switch.ts -> api/src/services/integrations',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/billing-platform/services/feedback.ts -> api/src/services/github',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/knowledge/services/librarian.ts -> api/src/services/tool-grants',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/comms/routes/comms/customer-authorities.ts -> api/src/db/seed-connectors',
    'Moves to platform/db.ts or sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/comms/routes/comms/customer-authorities.ts -> api/src/services/deepcrm-activation',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/comms/routes/comms/customer-authorities.ts -> api/src/services/deepcrm-readiness',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/comms/routes/comms/customer-authorities.ts -> api/src/services/deepcrm-sync',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/workflows/services/approvals.ts -> api/src/services/deepcrm-readiness',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/agents/index.ts -> api/src/services/dashboard-runtime',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/agents/routes/agent-avatar.ts -> api/src/services/attachments',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/agents/routes/agent-bindings.ts -> api/src/services/policy',
    'Moves to sections/workflows/public.ts when the workflows section migrates (Phase 5).',
  ],
  [
    'api/src/sections/agents/routes/agent-update.ts -> api/src/routes/knowledge-base-access',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/agents/routes/agents.ts -> api/src/routes/knowledge-base-access',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/agents/services/agent-card-secret-placement.ts -> api/src/services/infisical-vault',
    'Moves to sections/workflows/public.ts when the workflows section migrates (Phase 5).',
  ],
  [
    'api/src/sections/agents/services/agent-read-model.ts -> api/src/services/tool-call-attachments',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/agents/services/designer.ts -> api/src/services/web-search',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/agents/services/run-thinking.ts -> api/src/services/tool-call-attachments',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/deps.ts -> api/src/routes/knowledge-spreadsheets-context',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/routes/apps.ts -> api/src/routes/uploads',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/routes/integrations/deep-water-artifacts.ts -> api/src/routes/uploads',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/routes/integrations/handoffs.ts -> api/src/contracts/team',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/routes/integrations/handoffs.ts -> api/src/contracts/messaging',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/routes/integrations/products.ts -> api/src/services/personal-assistant',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/routes/integrations/research-run-origin.ts -> api/src/services/message-read-state',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/routes/integrations/research-run-origin.ts -> api/src/services/personal-assistant',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/routes/mcp-endpoint.ts -> api/src/routes/knowledge-base-access',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/routes/mcp-endpoint.ts -> api/src/routes/knowledge-spreadsheets-context',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/routes/mcp-endpoint.ts -> api/src/mcp/server',
    'Inbound MCP tool server stays in api/src/mcp/ while it bridges unmigrated tasks/knowledge/comms sections.',
  ],
  [
    'api/src/sections/integrations/routes/mcp-endpoint.ts -> api/src/mcp/tool-context',
    'Inbound MCP tool context stays in api/src/mcp/ while it bridges unmigrated tasks/knowledge/comms sections.',
  ],
  [
    'api/src/sections/integrations/routes/mcp-endpoint.ts -> api/src/services/policy',
    'Moves to sections/workflows/public.ts when the workflows section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/routes/mcp-endpoint.ts -> api/src/services/tasks',
    'Moves to sections/tasks/public.ts when the tasks section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/routes/mcp/shared.ts -> api/src/services/agent-tool-policy',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/routes/mcp/tools.ts -> api/src/services/agent-tool-policy',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/routes/mcp/tools.ts -> api/src/services/agent-tool-policy-registry',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/services/capabilities.ts -> api/src/services/run-access',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/services/deepcrm-activation.ts -> api/src/services/approval-resume',
    'Moves to sections/workflows/public.ts when the workflows section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/services/deepcrm-activation.ts -> api/src/services/comms/customer-provider-resolution',
    'Moves to sections/comms/public.ts when the comms section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/services/deepcrm-agent-tools.ts -> api/src/services/comms/access',
    'Moves to sections/comms/public.ts when the comms section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/services/deepcrm-readiness.ts -> api/src/services/uoa-roles',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/deepcrm-sync.ts -> api/src/services/comms/customer-provider-resolution',
    'Moves to sections/comms/public.ts when the comms section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/services/deepwater-research-run-access.ts -> api/src/services/message-read-state',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/services/integration-handoffs.ts -> api/src/contracts/team',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/integration-handoffs.ts -> api/src/contracts/messaging',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/services/integration-handoffs.ts -> api/src/services/message-delivery',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/services/integration-handoffs.ts -> api/src/services/message-read-model',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/integrations/services/integration-handoffs.ts -> api/src/services/personal-assistant',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/integrations/services/integrations.ts -> api/src/services/external-organization',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/integrations.ts -> api/src/services/team-target',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/integrations.ts -> api/src/services/identity-display',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/integrations.ts -> api/src/services/uoa-directory-cache',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/integrations.ts -> api/src/services/uoa-session',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/integrations.ts -> api/src/services/team-invite-alerts',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/integrations.ts -> api/src/services/user-session-lock',
    'Moves to sections/identity/public.ts when the identity section migrates (Phase 2).',
  ],
  [
    'api/src/sections/integrations/services/tool-call-attachments.ts -> api/src/services/attachments',
    'Moves to sections/knowledge/public.ts when the knowledge section migrates (Phase 3).',
  ],
  [
    'api/src/sections/integrations/services/tool-grants.ts -> api/src/services/agent-tool-policy',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
])

const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+['"](\.\.?\/[^'"]+)['"]|import\s*\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g
const RAW_CAST_RE = /\brequest\.(params|query|body)\s+as\s+/g
const HARDCODED_API_ROUTE_RE = /\b(?:app|fastify|instance|scopedApp)\.(?:get|post|put|patch|delete|head|options|all)\s*(?:<[^>]*>)?\s*\(\s*(['"`])\/api\//g

const walkTsFiles = (dir) => {
  if (!fs.existsSync(dir)) return []
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkTsFiles(full))
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      files.push(full)
    }
  }
  return files
}

const toPosix = (p) => p.split(path.sep).join('/')

const normalizeImportTarget = (fromFile, specifier) => {
  const raw = path.normalize(path.join(path.dirname(fromFile), specifier))
  return toPosix(raw).replace(/\.(js|ts|mjs|cjs)$/, '')
}

const sectionOf = (relPath) => {
  if (!relPath.startsWith(`${SECTIONS_ROOT}/`)) return null
  const rest = relPath.slice(`${SECTIONS_ROOT}/`.length)
  const parts = rest.split('/')
  if (parts.length < 2) return null // e.g. api/src/sections/registry.ts
  return parts[0]
}

const main = () => {
  const root = process.cwd()
  const files = walkTsFiles(path.join(root, API_SRC_ROOT))
    .map((abs) => toPosix(path.relative(root, abs)))
    .sort()

  const violations = []
  const usedAllowlist = new Set()

  for (const relFile of files) {
    const content = fs.readFileSync(path.join(root, relFile), 'utf8')
    const sourceSection = sectionOf(relFile)

    for (const match of content.matchAll(IMPORT_RE)) {
      const specifier = match[1] ?? match[2]
      if (!specifier) continue
      const target = normalizeImportTarget(relFile, specifier)
      const targetSection = sectionOf(`${target}.ts`)

      // Rule 1: imports originating inside a section
      if (sourceSection) {
        const sameSection = targetSection === sourceSection
        const isPlatform = target.startsWith(`${API_SRC_ROOT}/platform/`)
        const isOtherSectionPublic = Boolean(
          targetSection
          && targetSection !== sourceSection
          && target === `${SECTIONS_ROOT}/${targetSection}/public`,
        )

        if (!sameSection && !isPlatform && !isOtherSectionPublic) {
          const edge = `${relFile} -> ${target}`
          if (LEGACY_SECTION_ALLOWLIST.has(edge)) {
            usedAllowlist.add(edge)
          } else {
            violations.push(
              `[section-boundary] ${edge}: section '${sourceSection}' may only import its own files, api/src/platform/*, or another section's public.ts`,
            )
          }
        }
      }

      // Rule 2: external files reaching into a section's internals
      if (!sourceSection && targetSection) {
        const isPublicEntry = target === `${SECTIONS_ROOT}/${targetSection}/index`
          || target === `${SECTIONS_ROOT}/${targetSection}/public`
        if (!isPublicEntry) {
          violations.push(
            `[section-encapsulation] ${relFile} -> ${target}: import section '${targetSection}' via index.js or public.js only`,
          )
        }
      }
    }

    // Rules 3 & 4: route files inside migrated sections
    if (sourceSection && relFile.startsWith(`${SECTIONS_ROOT}/${sourceSection}/routes/`)) {
      for (const castMatch of content.matchAll(RAW_CAST_RE)) {
        violations.push(
          `[route-validation] ${relFile}: raw 'request.${castMatch[1]} as ...' cast is forbidden — validate with parseRequest/parseInput`,
        )
      }
      for (const routeMatch of content.matchAll(HARDCODED_API_ROUTE_RE)) {
        violations.push(
          `[route-prefix] ${relFile}: hardcoded '/api/' route prefix is forbidden — declare relative paths under defineApiSection`,
        )
      }
    }
  }

  for (const [edge] of LEGACY_SECTION_ALLOWLIST) {
    if (!usedAllowlist.has(edge)) {
      violations.push(
        `[stale-allowlist] ${edge}: remove stale entry from LEGACY_SECTION_ALLOWLIST in scripts/lint-api-sections.mjs`,
      )
    }
  }

  if (violations.length > 0) {
    console.error('API section boundary lint failed:')
    for (const v of violations) {
      console.error(` - ${v}`)
    }
    process.exit(1)
  }

  const sectionCount = new Set(files.map(sectionOf).filter(Boolean)).size
  console.log(
    `API section boundary lint passed (${sectionCount} migrated section(s), ${usedAllowlist.size} allowlisted legacy edge(s)).`,
  )
}

main()

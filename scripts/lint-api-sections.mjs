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
    'api/src/sections/inference/routes/model-tiers.ts -> api/src/routes/agent-model-team',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/inference/services/inference-model-catalog.ts -> api/src/services/agent-model-pins',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/inference/services/team-inference-model-catalog.ts -> api/src/services/agent-model-pins',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/inference/routes/local-executor-host.ts -> api/src/routes/executor-route-errors',
    'Moves to sections/executors/public.ts when the executors section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/routes/account-grant-write.ts -> api/src/routes/executor-agent-access-change',
    'Moves to sections/executors/public.ts when the executors section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/routes/account-grant-write.ts -> api/src/routes/executor-route-errors',
    'Moves to sections/executors/public.ts when the executors section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/routes/account-grant-write.ts -> api/src/routes/mcp/shared',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/routes/account-grant-write.ts -> api/src/services/agent-tool-policy',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/routes/auth-core.ts -> api/src/services/personal-assistant-avatar',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/routes/auth-core.ts -> api/src/services/system-agents-bootstrap',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/routes/auth-login.ts -> api/src/services/integrations',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/routes/auth-login.ts -> api/src/services/personal-assistant-avatar',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/routes/auth-login.ts -> api/src/services/system-agents-bootstrap',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/routes/auth-security.ts -> api/src/services/system-agents-bootstrap',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/routes/users.ts -> api/src/services/personal-assistant-avatar',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/routes/users.ts -> api/src/services/system-agents-bootstrap',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/services/accounts/account-grants-read.ts -> api/src/services/executor-management-reads',
    'Moves to sections/executors/public.ts when the executors section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/services/local-password-login.ts -> api/src/services/personal-assistant-avatar',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/services/local-password-login.ts -> api/src/services/system-agents-bootstrap',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/services/uoa-team-switch.ts -> api/src/services/integrations',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/identity/services/uoa-team-switch.ts -> api/src/services/system-agents-bootstrap',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/identity/services/users.ts -> api/src/services/private-agent-lifecycle',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/billing-platform/routes/ledger.ts -> api/src/services/run-timing-summary',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/billing-platform/services/admin-overview-counts.ts -> api/src/services/agent-model-pins',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/billing-platform/services/feedback.ts -> api/src/services/github',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/tasks/services/tasks.ts -> api/src/services/run-derived-read',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/knowledge/routes/knowledge-page-attachments.ts -> api/src/contracts/messaging',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/knowledge/routes/knowledge-finder.ts -> api/src/services/agent-core-documents',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/knowledge/routes/knowledge-provider-options.ts -> api/src/services/push-attention',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/knowledge/routes/uploads.ts -> api/src/contracts/messaging',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/knowledge/services/attachments.ts -> api/src/services/agent-read-primitives',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/knowledge/services/attachments.ts -> api/src/services/run-derived-read',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/knowledge/services/document-streams.ts -> api/src/services/run-disclosure',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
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
    'api/src/sections/workflows/routes/trigger-machine-access.ts -> api/src/routes/executor-route-errors',
    'Moves to sections/executors/public.ts when the executors section migrates (Phase 6).',
  ],
  [
    'api/src/sections/workflows/services/approval-effects.ts -> api/src/services/push-attention',
    'Moves to sections/messaging/public.ts when the messaging section migrates (Phase 4).',
  ],
  [
    'api/src/sections/workflows/services/approval-resume.ts -> api/src/services/run-resume-core',
    'Moves to sections/agents/public.ts when the agents section migrates (Phase 5).',
  ],
  [
    'api/src/sections/workflows/services/approvals.ts -> api/src/services/deepcrm-readiness',
    'Moves to sections/integrations/public.ts when the integrations section migrates (Phase 6).',
  ],
  [
    'api/src/sections/workflows/services/trigger-activity.ts -> api/src/services/run-access',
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

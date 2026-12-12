#!/usr/bin/env node

// The Related sweep's copy check (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md).
//
// A document's tickets, a customer's tickets and a ticket's "Presented in" are
// one shared component fed by one facade hook over `GET /api/v1/messaging/related`. This
// gate fails when a copy returns: the deleted panel, a placement that styles a
// card or looks up a parent itself, a second reader of the same link, or a
// reader that formats a card the owner should have.
//
// Pure over a map of path -> text, so the test can break each rule on purpose.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

export const PLACEMENTS = [
  'admin/src/components/features/knowledge/PagePreview.tsx',
  'admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx',
  'admin/src/components/features/projects/kanban/TaskDialog.tsx',
]
export const PANEL = 'admin/src/components/shared/RelatedPanel.tsx'
export const PILL = 'admin/src/components/primitives/EntityPill.tsx'
export const FACADE_DIRECTORY = 'admin/src/facades/related/'
export const SERVER_READERS = 'api/src/services/entity-related-readers.ts'
const RETIRED_PANEL = 'admin/src/components/features/knowledge/backlinks/BacklinksPanel.tsx'

/** The props a placement may pass: what the thing is and which groups. Nothing that draws or looks anything up. */
const ALLOWED_PROPS = new Set(['seed', 'groups'])

/** What draws a card's destination or kind: the panel and the pill take it from the card they are given. */
const FORMATTERS = /\b(buildEntityPath|buildNessieResourcePath)\b/

/** Facades that resolve a ticket, project or page by id: a parent lookup the server already did for the card. */
const PARENT_LOOKUPS = /facades\/(tasks|projects|knowledge|boards|channels)\b/

/** Props of every `<RelatedPanel …/>` in a source text, however it is wrapped over lines. */
const relatedPanelUses = (text) => {
  const uses = []
  for (const match of text.matchAll(/<RelatedPanel\b([\s\S]*?)\/>/g)) {
    const attributes = match[1]
    const names = [...attributes.matchAll(/(?:^|\s)([A-Za-z][\w-]*)=/g)].map((entry) => entry[1])
    uses.push({ attributes, names })
  }
  return uses
}

export const relatedSurfaceProblems = (files) => {
  const problems = []
  const text = (file) => files.get(file) ?? null

  if (files.has(RETIRED_PANEL)) problems.push(`${RETIRED_PANEL} is back: Related replaced it, so it stays deleted.`)
  for (const [file, source] of files) {
    if (file.startsWith('admin/src/') && /\bBacklinksPanel\b/.test(source)) {
      problems.push(`${file} names BacklinksPanel, which RelatedPanel replaced.`)
    }
    if (file.startsWith('admin/src/') && /\buseDocumentLinkedTickets\b/.test(source)) {
      problems.push(`${file} reads a document's tickets through the retired hook; ask RelatedPanel for 'document.tickets'.`)
    }
    if (file.startsWith('api/src/') && /\/pages\/:pageId\/tickets/.test(source)) {
      problems.push(`${file} serves a document's tickets from a second route; the one read is GET /api/v1/messaging/related.`)
    }
  }

  for (const placement of PLACEMENTS) {
    const source = text(placement)
    if (source === null) {
      problems.push(`${placement} is missing: the placement must exist and render RelatedPanel.`)
      continue
    }
    const uses = relatedPanelUses(source)
    if (uses.length === 0) problems.push(`${placement} does not render <RelatedPanel />.`)
    if (!/from '(?:\.\.?\/)+(?:components\/)?shared\/RelatedPanel'/.test(source)) {
      problems.push(`${placement} does not import RelatedPanel from components/shared.`)
    }
    for (const use of uses) {
      const extra = use.names.filter((name) => !ALLOWED_PROPS.has(name))
      if (extra.length > 0) {
        problems.push(`${placement} passes ${extra.join(', ')} to RelatedPanel: a placement names the thing and the groups, nothing that draws a card or looks up a parent.`)
      }
      for (const required of ALLOWED_PROPS) {
        if (!use.names.includes(required)) problems.push(`${placement} renders RelatedPanel without ${required}.`)
      }
    }
    if (/\bEntityPill\b/.test(source)) problems.push(`${placement} draws EntityPill itself; only RelatedPanel does.`)
  }

  for (const file of [PANEL, PILL]) {
    const source = text(file)
    if (source === null) {
      problems.push(`${file} is missing.`)
      continue
    }
    if (FORMATTERS.test(source) || (file === PANEL && /\bKINDS\b/.test(source))) {
      problems.push(`${file} formats a destination or kind; a card arrives with its destination.`)
    }
    if (PARENT_LOOKUPS.test(source)) problems.push(`${file} looks up a parent through a feature facade; the server resolved it for the card.`)
  }
  const panel = text(PANEL)
  if (panel !== null && !/facades\/related\/hooks/.test(panel)) problems.push(`${PANEL} does not read through the related facade hook.`)

  for (const [file, source] of files) {
    if (!file.startsWith('admin/src/')) continue
    if (/['"`]\/api\/v1\/messaging\/related\b/.test(source) && !file.startsWith(FACADE_DIRECTORY)) {
      problems.push(`${file} calls /api/v1/messaging/related; only ${FACADE_DIRECTORY} does.`)
    }
    if (/\bEntityPill\b/.test(source) && ![PANEL, PILL].includes(file) && !file.includes('/test/')) {
      problems.push(`${file} uses EntityPill; a reference is drawn by RelatedPanel.`)
    }
  }

  const readers = text(SERVER_READERS)
  if (readers === null) problems.push(`${SERVER_READERS} is missing.`)
  else if (FORMATTERS.test(readers) || /ref:\s*\{\s*kind:/.test(readers)) {
    problems.push(`${SERVER_READERS} builds a card itself; a card is the owner's (ticket-card.ts, the message card).`)
  }
  return problems
}

const walk = (relative, found = []) => {
  const absolute = path.join(REPO_ROOT, relative)
  if (!fs.existsSync(absolute)) return found
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const child = path.posix.join(relative, entry.name)
    if (entry.isDirectory()) walk(child, found)
    else if (/\.(ts|tsx)$/.test(entry.name)) found.push(child)
  }
  return found
}

export const readSources = () => {
  const files = new Map()
  for (const root of ['admin/src', 'api/src']) {
    for (const file of walk(root)) files.set(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'))
  }
  return files
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = relatedSurfaceProblems(readSources())
  if (problems.length > 0) {
    console.error('Related surfaces (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md):')
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }
  console.log('Related surfaces: three placements, one panel, one facade, no copy.')
}

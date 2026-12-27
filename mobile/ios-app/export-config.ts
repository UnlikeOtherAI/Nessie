/**
 * Exports single-source-of-truth navigation, admin-page, site-agent route, and
 * written page-help JSON catalogs for the pure-native Swift iOS app (`mobile/ios-app/`).
 *
 * Usage:
 *   pnpm --dir mobile exec tsx ios-app/export-config.ts <resourcesOutDir>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { financePageHelp } from '../../admin/src/facades/finance-help/page-help'
import { FINANCE_HELP_PAGES } from '../../admin/src/facades/finance-help/pages'
import { PAGE_HELP } from '../../admin/src/facades/page-help/content'
import { topicHelp } from '../../admin/src/facades/page-help/pages'
import { catalogText } from '../../admin/src/facades/page-help/words'
import type { PageHelpTopic } from '../../admin/src/lib/page-help-topics'
import { SURFACES } from '../../admin/src/navigation/surfaces'
import { SITE_AGENT_ROUTE_TEMPLATES } from '../../packages/schemas/src/site-agent-routes'
import { NATIVE_ADMIN_PAGES, SETTINGS_TWINS } from '../../packages/screen-bar/src/admin-pages'

const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it'] as const
const HELP_WORDS_DIR = fileURLToPath(new URL('../src/core/services/help-words', import.meta.url).href)
const PLACEHOLDER_MATCH = ['__0__', '$1', '$2', '$3', '$4', '$5'] as unknown as RegExpMatchArray

interface ExportedSurfaceRow {
  pattern: string
  root: string
  section: string
  depth: number
  type: string
  parent?: string
  splitInline?: boolean
  parentPath?: string
}

const exportSurfaces = (): ExportedSurfaceRow[] =>
  SURFACES.map(row => {
    const out: ExportedSurfaceRow = {
      pattern: row.pattern.source,
      root: row.root,
      section: row.section,
      depth: row.depth,
      type: row.type,
    }
    if (row.parent) out.parent = row.parent
    if (row.splitInline) out.splitInline = true
    if (row.parentOf) {
      const parentInfo = row.parentOf(PLACEHOLDER_MATCH)
      if (parentInfo?.pathname) out.parentPath = parentInfo.pathname
    }
    return out
  })

const exportPageHelp = (locale: string): Record<string, unknown> => {
  const raw = JSON.parse(
    readFileSync(join(HELP_WORDS_DIR, `${locale}.generated.json`), 'utf8'),
  ) as Record<string, unknown>
  const text = catalogText(namespace => raw[namespace])
  const topics: Record<string, unknown> = {}
  for (const key of Object.keys(PAGE_HELP).sort() as PageHelpTopic[]) {
    topics[key] = topicHelp(key, text)
  }
  topics.finance = financePageHelp('home', text)
  for (const pageId of FINANCE_HELP_PAGES) {
    topics[`finance:${pageId}`] = financePageHelp(pageId, text)
  }
  return topics
}

const outDir = process.argv[2]
if (!outDir) {
  throw new Error('Usage: tsx ios-app/export-config.ts <resourcesOutDir>')
}

const targetRoot = resolve(outDir)
const configDir = join(targetRoot, 'Config')
const pageHelpDir = join(targetRoot, 'PageHelp')
mkdirSync(configDir, { recursive: true })
mkdirSync(pageHelpDir, { recursive: true })

const surfaces = exportSurfaces()
writeFileSync(join(configDir, 'surfaces.generated.json'), `${JSON.stringify(surfaces)}\n`)
writeFileSync(
  join(configDir, 'admin-pages.generated.json'),
  `${JSON.stringify({ pages: NATIVE_ADMIN_PAGES, twins: SETTINGS_TWINS })}\n`,
)
writeFileSync(
  join(configDir, 'site-agent-routes.generated.json'),
  `${JSON.stringify(SITE_AGENT_ROUTE_TEMPLATES)}\n`,
)

for (const locale of LOCALES) {
  const catalog = exportPageHelp(locale)
  writeFileSync(join(pageHelpDir, `${locale}.generated.json`), `${JSON.stringify(catalog)}\n`)
}

console.log(
  `export-config: ${surfaces.length} surfaces, ${Object.keys(NATIVE_ADMIN_PAGES).length} admin pages, `
    + `${SITE_AGENT_ROUTE_TEMPLATES.length} site-agent routes, ${LOCALES.length} page-help locales`,
)

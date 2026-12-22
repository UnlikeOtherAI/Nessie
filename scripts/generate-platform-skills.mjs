import { readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, relative, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceArgument = process.argv.indexOf('--source-root')
const sourceRoot = sourceArgument < 0 ? root : resolve(process.argv[sourceArgument + 1])
const source = resolve(sourceRoot, 'docs/platform-skills')
const MarkdownIt = createRequire(resolve(root, 'packages/knowledge/package.json'))('markdown-it')
const groups = { browser: 'Browser', 'navigate-nessie': 'Product guidance', clients: 'Product guidance',
  'cfo-onboarding': 'Product guidance',
  'finance-month-end': 'Product guidance',
  'finance-commercial-tax': 'Product guidance',
  'finance-personal-tax': 'Product guidance',
  'setup-clients': 'Product guidance', 'author-skills': 'Authoring', 'wireframe-authoring': 'Authoring',
  'app-release-takeover': 'Product guidance', 'app-release-setup': 'Product guidance',
  // The Sales Director is one index and ten skills of pages: a bundle must fit one content check
  // (docs/standards/platform-skills.md), so its 38 pages cannot sit in one skill.
  'sales-director': 'Product guidance', 'sales-director-start': 'Product guidance',
  'sales-director-sources': 'Product guidance', 'sales-director-strategy': 'Product guidance',
  'sales-director-prospecting': 'Product guidance', 'sales-director-tenders': 'Product guidance',
  'sales-director-enquiries': 'Product guidance', 'sales-director-growth': 'Product guidance',
  'sales-director-ongoing': 'Product guidance', 'sales-director-situations': 'Product guidance',
  'sales-director-trades': 'Product guidance',
  'maths-tutor': 'Product guidance', 'languages-tutor': 'Product guidance',
  'science-tutor': 'Product guidance', 'history-tutor': 'Product guidance', 'study-coach': 'Product guidance',
  'meals-and-shopping': 'Product guidance', 'calendar-keeper': 'Product guidance',
  'household-paperwork': 'Product guidance', 'family-holidays': 'Product guidance',
  // What an agent reads when it is asked to build or run its own team of sub-agents.
  'design-your-team': 'Product guidance',
  // Where a document belongs and how an agent finds it again: its own documents and their map,
  // a project's documents, a team space, a ticket.
  'organise-documents': 'Product guidance',
  // How an agent runs work on a board: tickets that say what done means, evals, checklists, honest moves.
  'project-management': 'Product guidance',
  // How an agent uses the local t3-code MCP server on a paired Nessie Computer.
  't3-mcp': 'Product guidance',
  // Engineering & CTO skills (available on demand, zero always-on prompt bloat).
  'cto-onboarding': 'Engineering',
  // Questions a whole project into a brief, an architecture and a decision log.
  'grill-me': 'Engineering',
  'grill-with-docs': 'Engineering',
  'to-spec': 'Engineering',
  'to-tickets': 'Engineering',
  'implement': 'Engineering',
  'diagnosing-bugs': 'Engineering',
  'code-review': 'Engineering',
  'retro': 'Engineering',
  'codebase-design': 'Engineering',
  'connect-sentry': 'Engineering',
  'connect-clients-to-product': 'Engineering',
  'connect-signals': 'Engineering',
  'promise-keeper': 'Engineering' }
const validPath = (path) => path && !/[\\\u0000-\u001f:%?#]/u.test(path)
  && !path.startsWith('/') && path.split('/').every((part) => part && part !== '..' && part !== '.')

const markdownFiles = async (directory) => {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name)
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not bundled: ${path}`)
    if (entry.isDirectory()) files.push(...await markdownFiles(path))
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(path)
    else throw new Error(`Only Markdown belongs in a platform skill: ${path}`)
  }
  return files.sort()
}

// Each jurisdiction has a separate bundle so a run reads only the relevant registration's guidance.
for (const slug of (await readdir(source)).sort()) {
  if (/^finance-accounting-[a-z]{2}$/.test(slug)) groups[slug] = 'Product guidance'
}

const corpus = []
for (const [slug, category] of Object.entries(groups)) {
  const directory = resolve(source, slug)
  const documents = await Promise.all((await markdownFiles(directory)).map(async (filename) => ({
    path: relative(directory, filename).replaceAll('\\', '/'), body: (await readFile(filename, 'utf8')).replaceAll('\r\n', '\n'),
  })))
  const entrypoint = documents.find((document) => document.path === 'SKILL.md')
  if (!entrypoint) throw new Error(`${slug} is missing SKILL.md`)
  const frontmatter = /^---\nname:\s*(.+)\ndescription:\s*(.+)\n---\n/u.exec(entrypoint.body)
  if (!frontmatter) throw new Error(`${slug} requires name and description frontmatter`)
  const unquote = (value) => value.startsWith('"') ? JSON.parse(value) : value
  const name = unquote(frontmatter[1]); const description = unquote(frontmatter[2])
  if (name.length > 120 || description.length > 600) throw new Error(`${slug} catalogue metadata exceeds bounds`)
  for (const document of documents) {
    if (!validPath(document.path) || document.body.length > 200_000) throw new Error(`Invalid guide ${document.path}`)
    for (const block of new MarkdownIt().parse(document.body, {})) for (const token of block.children ?? []) {
      if (token.type !== 'link_open') continue
      const href = token.attrGet('href')
      if (!href || /^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith('//') || href.startsWith('#')) continue
      const path = decodeURIComponent(href.split('#')[0])
      if (!path.endsWith('.md') && !path.split(/[?#]/u)[0].endsWith('.md')) continue
      const targetPath = posix.join(posix.dirname(document.path), path)
      if (!validPath(path) || !validPath(targetPath) || !documents.some((target) => target.path === targetPath)) {
        throw new Error(`${slug}/${document.path} has an invalid bundle reference: ${path}`)
      }
    }
  }
  corpus.push({ slug, name, description, category, documents,
    ...(slug === 'wireframe-authoring' || slug === 'design-your-team' || slug === 'organise-documents'
      || slug === 'project-management'
      || category === 'Engineering'
      || slug === 'cfo-onboarding'
      || slug.startsWith('app-release-') || slug.startsWith('finance-')
      ? { defaultLoadMode: 'available' } : {}) })
}
const output = '// Generated from docs/platform-skills by scripts/generate-platform-skills.mjs.\n'
  + '// Edit the Markdown source, then regenerate. This data is compiled into the API image.\n'
  + 'import type { InitialPlatformSkill } from \'@nessie/knowledge\'\n\n'
  + `export const INITIAL_PLATFORM_SKILLS: readonly InitialPlatformSkill[] = ${JSON.stringify(corpus, null, 2)}\n`
const destination = resolve(root, 'api/src/services/platform-skill-seed-data.ts')
if (process.argv.includes('--check')) {
  // A Windows checkout writes CRLF; the sources are compared as LF, so is this.
  const current = (await readFile(destination, 'utf8')).replaceAll('\r\n', '\n')
  if (current !== output) throw new Error('Platform skill seed data is stale; regenerate from Markdown')
} else await writeFile(destination, output)
console.log(`Validated ${corpus.length} platform skills and ${corpus.reduce((sum, skill) => sum + skill.documents.length, 0)} documents`)

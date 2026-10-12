import { readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceArgument = process.argv.indexOf('--source-root')
const sourceRoot = sourceArgument < 0 ? root : resolve(process.argv[sourceArgument + 1])
const source = resolve(sourceRoot, 'docs/platform-skills')
const groups = { browser: 'Browser', 'navigate-nessie': 'Product guidance', clients: 'Product guidance',
  'setup-clients': 'Product guidance', 'author-skills': 'Authoring' }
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
    for (const link of document.body.matchAll(/\[[^\]]*\]\(([^\s)]+)\)/gu)) {
      const path = link[1]
      if (!validPath(path) || !documents.some((target) => target.path === path)) {
        throw new Error(`${slug}/${document.path} has an invalid bundle reference: ${path}`)
      }
    }
  }
  corpus.push({ slug, name, description, category, documents })
}
const output = '// Generated from docs/platform-skills by scripts/generate-platform-skills.mjs.\n'
  + '// Edit the Markdown source, then regenerate. This data is compiled into the API image.\n'
  + 'import type { InitialPlatformSkill } from \'@nessie/knowledge\'\n\n'
  + `export const INITIAL_PLATFORM_SKILLS: readonly InitialPlatformSkill[] = ${JSON.stringify(corpus, null, 2)}\n`
const destination = resolve(root, 'api/src/services/platform-skill-seed-data.ts')
if (process.argv.includes('--check')) {
  if (await readFile(destination, 'utf8') !== output) throw new Error('Platform skill seed data is stale; regenerate from Markdown')
} else await writeFile(destination, output)
console.log(`Validated ${corpus.length} platform skills and ${corpus.reduce((sum, skill) => sum + skill.documents.length, 0)} documents`)

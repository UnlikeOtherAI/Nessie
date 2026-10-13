import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { CatalogSourceSchema, detectSecrets } from '@nessie/schemas'
import { catalogStructuralFindings, pinnedFetch } from '@nessie/runtime'
import { assertBundlePath, ensureInitialPlatformSkills, validatePlatformSkillReferences } from '@nessie/knowledge'

export const PUBLIC_SKILL_REPOSITORY = 'UnlikeOtherAI/nessie-skills'
export class PublicSkillImportError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}
export const PublicSkillImportInputSchema = z.object({
  commit: z.string().regex(/^[a-f0-9]{40}$/u), manifestPath: z.string().max(500).default('catalog.json'),
  slugs: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,79}$/u)).max(200).optional(),
}).strict()
const SkillManifestEntrySchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/u), name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(600), category: z.string().trim().min(1).max(120),
  origin: z.enum(['community', 'nessie']), source: CatalogSourceSchema.nullable(),
  documents: z.array(z.object({ path: z.string().max(500), file: z.string().max(500),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u) }).strict()).min(1).max(200),
}).strict()
const ManifestSchema = z.object({ schemaVersion: z.literal(1), skills: z.array(SkillManifestEntrySchema).max(200),
  apps: z.array(z.unknown()).max(200) }).strict()
type Fetcher = typeof pinnedFetch

const readBoundedText = async (url: string, maxBytes: number, fetcher: Fetcher,
  accept = 'text/plain'): Promise<string> => {
  const response = await fetcher(url, { headers: { Accept: accept }, signal: AbortSignal.timeout(15_000) })
  if (!response.ok || !response.body) throw new PublicSkillImportError(400, 'That committed catalogue file is unavailable')
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > maxBytes) throw new PublicSkillImportError(400, 'The catalogue file is too large')
      chunks.push(chunk.value)
    }
  } finally { await reader.cancel().catch(() => undefined) }
  const value = Buffer.concat(chunks)
  if (value.includes(0)) throw new PublicSkillImportError(400, 'Catalogue instructions must be UTF-8 text')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(value) } catch {
    throw new PublicSkillImportError(400, 'Catalogue instructions must be valid UTF-8')
  }
}

const readPublicText = (commit: string, path: string, maxBytes: number, fetcher: Fetcher): Promise<string> => {
  assertBundlePath(path)
  const encodedPath = path.split('/').map(encodeURIComponent).join('/')
  return readBoundedText(`https://raw.githubusercontent.com/${PUBLIC_SKILL_REPOSITORY}/${commit}/${encodedPath}`,
    maxBytes, fetcher)
}

const loadManifest = async (input: z.infer<typeof PublicSkillImportInputSchema>, fetcher: Fetcher) => {
  if (!input.manifestPath.endsWith('.json')) throw new PublicSkillImportError(400, 'Choose a JSON catalogue manifest')
  const manifestText = await readPublicText(input.commit, input.manifestPath, 512_000, fetcher)
  const manifest = ManifestSchema.parse(JSON.parse(manifestText))
  const tree = z.object({ truncated: z.boolean(), tree: z.array(z.object({
    path: z.string(), mode: z.string(), type: z.string(),
  })) }).parse(JSON.parse(await readBoundedText(
    `https://api.github.com/repos/${PUBLIC_SKILL_REPOSITORY}/git/trees/${input.commit}?recursive=1`,
    2_000_000, fetcher, 'application/vnd.github+json')))
  if (tree.truncated) throw new PublicSkillImportError(400, 'The committed file inventory is incomplete')
  for (const path of [input.manifestPath, ...manifest.skills.flatMap((skill) =>
    [...skill.documents.map((doc) => doc.file), ...(skill.source?.notices ?? ['LICENSE'])])]) {
    assertBundlePath(path)
    const file = tree.tree.find((item) => item.path === path)
    if (!file || file.type !== 'blob' || file.mode !== '100644') {
      throw new PublicSkillImportError(400, 'Catalogue files must be ordinary nonexecutable files, never symlinks')
    }
  }
  if (new Set(manifest.skills.map((item) => item.slug)).size !== manifest.skills.length) {
    throw new PublicSkillImportError(400, 'The catalogue repeats a skill slug')
  }
  return manifest
}
const resolvedManifestSource = (entry: z.infer<typeof SkillManifestEntrySchema>, commit: string) =>
  entry.source ?? { repository: `https://github.com/${PUBLIC_SKILL_REPOSITORY}`,
    commit, paths: entry.documents.map(doc => doc.file), authors: ['UnlikeOtherAI'], license: 'MIT',
    notices: ['LICENSE'], changes: 'Original Nessie guidance imported from the named commit',
    adaptedHashes: Object.fromEntries(entry.documents.map(doc => [doc.path, doc.sha256])) }

export const previewPublicSkillImport = async (raw: unknown, fetcher: Fetcher = pinnedFetch) => {
  const input = PublicSkillImportInputSchema.parse(raw), manifest = await loadManifest(input, fetcher)
  return { commit: input.commit, skills: manifest.skills.map(({ documents, ...entry }) =>
    ({ ...entry, source: resolvedManifestSource({ ...entry, documents }, input.commit) })),
    appsCount: manifest.apps.length }
}

/** Public repository files are data. No hook, package, shell or remote instruction is executed. */
export const importPublicSkills = async (
  prisma: PrismaClient, actorId: string, raw: unknown, fetcher: Fetcher = pinnedFetch,
) => {
  const input = PublicSkillImportInputSchema.parse(raw), manifest = await loadManifest(input, fetcher)
  const chosen = input.slugs ? new Set(input.slugs) : null
  if (chosen && [...chosen].some((slug) => !manifest.skills.some((skill) => skill.slug === slug))) {
    throw new PublicSkillImportError(400, 'A selected skill is absent from this committed catalogue')
  }
  const retained: string[] = [], imported: Array<{ slug: string; skillId: string }> = []
  const noticeCache = new Map<string, Promise<{ path: string; body: string }>>()
  for (const entry of manifest.skills.filter((skill) => !chosen || chosen.has(skill.slug))) {
    if (catalogStructuralFindings({ format: 1, subjectKind: 'skill_bundle', metadata: entry,
      documents: [], dependenciesComplete: true }).some(finding => finding.criterion === 'secret.material')) {
      throw new PublicSkillImportError(400, 'The imported metadata contains credential material')
    }
    if (await prisma.platformSkill.findUnique({ where: { slug: entry.slug }, select: { id: true } })) {
      retained.push(entry.slug); continue
    }
    const documents: Array<{ path: string; body: string }> = []
    for (const document of entry.documents) {
      assertBundlePath(document.path); assertBundlePath(document.file)
      if (!document.path.endsWith('.md') || !document.file.startsWith(`skills/${entry.slug}/`)) {
        throw new PublicSkillImportError(400, 'Every instruction must be Markdown in its own skill bundle')
      }
      const body = await readPublicText(input.commit, document.file, 200_000, fetcher)
      if (createHash('sha256').update(body).digest('hex') !== document.sha256) {
        throw new PublicSkillImportError(400, 'The instruction file does not match its committed hash')
      }
      if (detectSecrets(body).length) throw new PublicSkillImportError(400, 'The imported instructions contain credential material')
      documents.push({ path: document.path, body })
    }
    if (new Set(documents.map((doc) => doc.path)).size !== documents.length
      || !documents.some((doc) => doc.path === 'SKILL.md' && doc.body.trim())) {
      throw new PublicSkillImportError(400, 'Each skill requires one nonempty SKILL.md and unique document paths')
    }
    validatePlatformSkillReferences(documents)
    const provenance = resolvedManifestSource(entry, input.commit)
    const licenseNotices = await Promise.all(provenance.notices.map(path => {
      let notice = noticeCache.get(path)
      if (!notice) {
        notice = readPublicText(input.commit, path, 20_000, fetcher).then(body => ({ path, body }))
        noticeCache.set(path, notice)
      }
      return notice
    }))
    const source = { ...provenance, licenseNotices,
      distribution: { repository: `https://github.com/${PUBLIC_SKILL_REPOSITORY}`, commit: input.commit } }
    if (catalogStructuralFindings({ format: 1, subjectKind: 'skill_bundle', metadata: { source },
      documents: [], dependenciesComplete: true }).some(finding => finding.criterion === 'secret.material')) {
      throw new PublicSkillImportError(400, 'The imported notices contain credential material')
    }
    // Category names resolve against the existing taxonomy; imports never overwrite a current bundle.
    await ensureInitialPlatformSkills(prisma, [{ ...entry, source, documents,
      defaultLoadMode: entry.slug === 'unslop' ? 'always' : null }], { actorId })
    const skill = await prisma.platformSkill.findUniqueOrThrow({ where: { slug: entry.slug }, select: { id: true } })
    await prisma.catalogCurationAudit.create({ data: { subjectKind: 'skill_bundle', subjectId: skill.id,
      actorId, action: 'skill.imported', details: { repository: PUBLIC_SKILL_REPOSITORY, commit: input.commit,
        manifestPath: input.manifestPath } as Prisma.InputJsonValue } })
    imported.push({ slug: entry.slug, skillId: skill.id })
  }
  return { imported, retained }
}

import { parse as parseYaml, stringify as stringifyYaml, YAMLParseError } from 'yaml'
import { z } from 'zod'

import {
  SKILL_REFERENCE_MAX_BYTES,
  SKILL_REFERENCES_MAX,
  SKILL_SLUG_PATTERN,
  SkillDescriptionSchema,
  SkillNameSchema,
  SkillRulesSchema,
  SkillSlugSchema,
  SkillToolIdsSchema,
  slugifySkillName,
  utf8ByteLength,
  type SkillImportFile,
  type SkillImportSkippedFile,
  type SkillReferenceMimeType,
} from './skills.js'

/**
 * `SKILL.md` (docs/standards/skills.md → "Import and export"): a Markdown
 * file with YAML frontmatter holding `name` and `description`, the
 * instructions as the body, and Nessie's fields under one `nessie:` key — so
 * a file from anywhere imports with its two required fields and a file Nessie
 * exports reads correctly elsewhere. The parser and the writer are this one
 * module, round-trip tested.
 */

export const SKILL_FILE_NAME = 'SKILL.md'

export class SkillFileError extends Error {
  constructor(
    message: string,
    /** Which part of the file is wrong, for the import form to point at. */
    public readonly field: 'frontmatter' | 'name' | 'description' | 'nessie',
  ) {
    super(message)
    this.name = 'SkillFileError'
  }
}

const NessieFrontmatterSchema = z.object({
  /** The display name when the file's `name` is a slug; Nessie writes it. */
  title: SkillNameSchema.optional(),
  tools: z.string().trim().min(1).array().optional(),
  rules: z.string().trim().min(1).array().optional(),
  references: z.string().trim().min(1).array().optional(),
}).strict()

const FrontmatterSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().min(1),
  nessie: NessieFrontmatterSchema.optional(),
}).passthrough()

export type ParsedSkillFile = {
  slug: string
  name: string
  description: string
  instructions: string
  /** As written, before this installation says which are operation ids. */
  toolIds: string[]
  rules: string[]
  /** The reference files the frontmatter names; the bytes come from beside the file. */
  referenceNames: string[]
}

const FRONTMATTER_OPEN = /^---\r?\n/
const FRONTMATTER_CLOSE = /\r?\n---(?:\r?\n|$)/

const firstHeading = (body: string): string | null => {
  const match = /^#\s+(.+?)\s*$/m.exec(body)
  return match?.[1] ?? null
}

/** Turn `check-against-the-rules` into `Check against the rules`. */
const humanise = (slug: string): string => {
  const words = slug.replace(/-+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const parseFrontmatter = (text: string): { data: unknown; body: string } => {
  if (!FRONTMATTER_OPEN.test(text)) {
    throw new SkillFileError('SKILL.md starts with a --- frontmatter block naming the skill', 'frontmatter')
  }
  const afterOpen = text.replace(FRONTMATTER_OPEN, '')
  const close = FRONTMATTER_CLOSE.exec(afterOpen)
  if (!close) throw new SkillFileError('The frontmatter block is not closed with ---', 'frontmatter')
  const yamlText = afterOpen.slice(0, close.index)
  const body = afterOpen.slice(close.index + close[0].length).replace(/^(?:\r?\n)+/, '')
  try {
    return { data: parseYaml(yamlText), body }
  } catch (cause) {
    const detail = cause instanceof YAMLParseError ? cause.message.split('\n')[0] : 'not valid YAML'
    throw new SkillFileError(`The frontmatter could not be read: ${detail}`, 'frontmatter')
  }
}

/** Read a `SKILL.md`; refuses a missing `name` or `description` by field. */
export const parseSkillFile = (text: string): ParsedSkillFile => {
  const { data, body } = parseFrontmatter(text)
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new SkillFileError('The frontmatter is a mapping with name and description', 'frontmatter')
  }
  const record = data as Record<string, unknown>
  if (typeof record.name !== 'string' || record.name.trim().length === 0) {
    throw new SkillFileError('The frontmatter needs a name', 'name')
  }
  if (typeof record.description !== 'string' || record.description.trim().length === 0) {
    throw new SkillFileError('The frontmatter needs a description', 'description')
  }
  const parsed = FrontmatterSchema.safeParse(data)
  if (!parsed.success) {
    throw new SkillFileError('The nessie section holds title, tools, rules and references', 'nessie')
  }
  const { name: fileName, description, nessie } = parsed.data
  const nameIsSlug = SKILL_SLUG_PATTERN.test(fileName.trim())
  const slug = nameIsSlug ? fileName.trim() : slugifySkillName(fileName)
  const name = nameIsSlug ? nessie?.title ?? firstHeading(body) ?? humanise(fileName.trim()) : fileName.trim()
  const parsedName = SkillNameSchema.safeParse(name)
  if (!parsedName.success) throw new SkillFileError('The name is limited to 80 characters', 'name')
  const parsedDescription = SkillDescriptionSchema.safeParse(description.replace(/\s+/g, ' '))
  if (!parsedDescription.success) {
    throw new SkillFileError('The description is limited to 300 characters', 'description')
  }
  if (!SkillSlugSchema.safeParse(slug).success) throw new SkillFileError('The name gives no usable slug', 'name')
  const toolIds = SkillToolIdsSchema.safeParse(nessie?.tools ?? [])
  if (!toolIds.success) throw new SkillFileError('nessie.tools lists at most 12 tool ids, each once', 'nessie')
  const rules = SkillRulesSchema.safeParse(nessie?.rules ?? [])
  if (!rules.success) throw new SkillFileError('nessie.rules lists at most 40 sentences of 600 characters', 'nessie')
  return {
    slug,
    name: parsedName.data,
    description: parsedDescription.data,
    instructions: body.replace(/\s+$/, ''),
    toolIds: toolIds.data,
    rules: rules.data,
    referenceNames: nessie?.references ?? [],
  }
}

export type SkillFileInput = {
  slug: string
  name: string
  description: string
  instructions: string
  toolIds: readonly string[]
  rules: readonly string[]
  references: readonly { name: string }[]
}

/** Write a `SKILL.md`; `parseSkillFile` reads it back to the same values. */
export const writeSkillFile = (skill: SkillFileInput): string => {
  const nessie: Record<string, unknown> = { title: skill.name }
  if (skill.toolIds.length > 0) nessie.tools = [...skill.toolIds]
  if (skill.rules.length > 0) nessie.rules = [...skill.rules]
  if (skill.references.length > 0) nessie.references = skill.references.map((reference) => reference.name)
  const frontmatter = stringifyYaml({ name: skill.slug, description: skill.description, nessie }, { lineWidth: 0 })
  return `---\n${frontmatter}---\n${skill.instructions.replace(/\s+$/, '')}\n`
}

/** Text a skill may carry beside its `SKILL.md`, by extension. */
const TEXT_REFERENCE_TYPES: Record<string, SkillReferenceMimeType> = {
  csv: 'text/csv',
  json: 'application/json',
  markdown: 'text/markdown',
  md: 'text/markdown',
  txt: 'text/plain',
  yaml: 'application/yaml',
  yml: 'application/yaml',
}

/** Programs and their bytes: never imported, always named in the result. */
const SCRIPT_EXTENSIONS = new Set([
  'app', 'bash', 'bat', 'bin', 'c', 'cc', 'cjs', 'cmd', 'com', 'cpp', 'cs', 'cts', 'dll', 'exe', 'fish', 'go', 'h',
  'hpp', 'jar', 'java', 'js', 'jsx', 'kt', 'lua', 'mjs', 'msi', 'mts', 'php', 'pl', 'ps1', 'psm1', 'py', 'pyc', 'r',
  'rb', 'rs', 'scala', 'sh', 'so', 'swift', 'ts', 'tsx', 'vb', 'vbs', 'wasm', 'zsh',
])

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

export const skillReferenceMimeType = (name: string): SkillReferenceMimeType | null => {
  const base = baseName(name)
  const extension = base.includes('.') ? base.split('.').pop()?.toLowerCase() ?? '' : ''
  return TEXT_REFERENCE_TYPES[extension] ?? null
}

export const isScriptFileName = (name: string): boolean => {
  const base = baseName(name)
  const extension = base.includes('.') ? base.split('.').pop()?.toLowerCase() ?? '' : ''
  return SCRIPT_EXTENSIONS.has(extension)
}

export type ClassifiedSkillImport = {
  /** The `SKILL.md`, the shallowest one when a folder holds several. */
  skillFile: SkillImportFile | null
  references: { name: string; body: string; mimeType: SkillReferenceMimeType }[]
  skipped: SkillImportSkippedFile[]
}

/**
 * Sort a pasted file or a folder upload into the skill, its text references
 * and what is left out — scripts and anything else that is not text, an
 * oversized text file, the eleventh, and a second file of the same name.
 */
export const classifySkillImportFiles = (files: readonly SkillImportFile[]): ClassifiedSkillImport => {
  const skillFiles = files
    .filter((file) => baseName(file.name).toUpperCase() === SKILL_FILE_NAME.toUpperCase())
    .sort((a, b) => a.name.split(/[\\/]/).length - b.name.split(/[\\/]/).length)
  const skillFile = skillFiles[0] ?? null
  const references: ClassifiedSkillImport['references'] = []
  const skipped: SkillImportSkippedFile[] = []
  const seen = new Set<string>()
  for (const file of files) {
    if (file === skillFile) continue
    const name = baseName(file.name)
    if (name.toUpperCase() === SKILL_FILE_NAME.toUpperCase()) continue
    if (isScriptFileName(name)) {
      skipped.push({ name, reason: 'script' })
      continue
    }
    const mimeType = skillReferenceMimeType(name)
    if (!mimeType) {
      skipped.push({ name, reason: 'not_text' })
      continue
    }
    if (utf8ByteLength(file.body) > SKILL_REFERENCE_MAX_BYTES) {
      skipped.push({ name, reason: 'too_large' })
      continue
    }
    if (seen.has(name.toLowerCase())) {
      skipped.push({ name, reason: 'duplicate' })
      continue
    }
    if (references.length >= SKILL_REFERENCES_MAX) {
      skipped.push({ name, reason: 'too_many' })
      continue
    }
    seen.add(name.toLowerCase())
    references.push({ name, body: file.body, mimeType })
  }
  return { skillFile, references, skipped }
}

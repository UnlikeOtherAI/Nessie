import {
  SKILL_DESCRIPTION_MAX,
  SKILL_INSTRUCTIONS_MAX_BYTES,
  SKILL_NAME_MAX,
  SKILL_REFERENCE_MAX_BYTES,
  SKILL_REFERENCES_MAX,
  SKILL_RULE_MAX_CHARS,
  SKILL_RULES_MAX,
  SKILL_TOOL_IDS_MAX,
  type SkillImportFile,
  type SkillReferenceInput,
} from './skills.js'

const EXTERNAL_URL_PATTERN = /\bhttps?:\/\/[^\s"'<>)\]]+/gi

export const SKILL_TEXT_REFERENCE_EXTENSIONS = new Map<string, string>([
  ['.csv', 'text/csv'],
  ['.json', 'application/json'],
  ['.md', 'text/markdown'],
  ['.txt', 'text/plain'],
  ['.yaml', 'application/yaml'],
  ['.yml', 'application/yaml'],
])

export type ParsedSkillMarkdown = {
  description: string
  instructions: string
  name: string
  references: string[]
  rules: string[]
  toolIds: string[]
}

export type PreparedSkillFolderImport = {
  parsed: ParsedSkillMarkdown
  references: SkillReferenceInput[]
  skippedFiles: Array<{ name: string; reason: string }>
}

export class SkillFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SkillFileError'
  }
}

export const findSkillExternalUrls = (source: string): string[] => {
  const found = source.match(EXTERNAL_URL_PATTERN) ?? []
  return [...new Set(found.map((url) => url.replace(/[.,;:!?]+$/, '')))]
}

export const normalizeSkillSlug = (value: string): string => {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  if (slug.length < 2) {
    throw new SkillFileError('Skill name must contain at least two letters or digits to form a slug')
  }
  return slug
}

const unquoteYamlScalar = (raw: string): string => {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith('\'') && trimmed.endsWith('\'')))) {
    const inner = trimmed.slice(1, -1)
    return trimmed.startsWith('"')
      ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\')
      : inner.replace(/''/g, '\'')
  }
  return trimmed
}

const parseInlineArray = (raw: string): string[] => {
  const inner = raw.trim().slice(1, -1).trim()
  if (!inner) return []
  return inner.split(',').map((part) => unquoteYamlScalar(part)).filter((part) => part.length > 0)
}

const readFrontmatterBlock = (raw: string): { body: string; frontmatter: string } => {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    throw new SkillFileError('SKILL.md must begin with YAML frontmatter delimited by ---')
  }
  const endIndex = normalized.indexOf('\n---\n', 4)
  if (endIndex === -1) {
    throw new SkillFileError('SKILL.md frontmatter is missing a closing --- delimiter')
  }
  return {
    body: normalized.slice(endIndex + 5).trim(),
    frontmatter: normalized.slice(4, endIndex),
  }
}

const readFoldedBlock = (lines: string[], startIndex: number, minIndent: number): { next: number; value: string } => {
  const parts: string[] = []
  let i = startIndex
  while (i < lines.length) {
    const line = lines[i]!
    if (line.trim().length === 0) {
      parts.push('')
      i += 1
      continue
    }
    const indent = line.length - line.trimStart().length
    if (indent < minIndent) break
    parts.push(line.trim())
    i += 1
  }
  return { next: i, value: parts.join(' ').replace(/\s+/g, ' ').trim() }
}

const readYamlList = (lines: string[], startIndex: number, minIndent: number): { items: string[]; next: number } => {
  const items: string[] = []
  let i = startIndex
  while (i < lines.length) {
    const line = lines[i]!
    if (line.trim().length === 0) {
      i += 1
      continue
    }
    const indent = line.length - line.trimStart().length
    if (indent < minIndent) break
    const trimmed = line.trim()
    if (!trimmed.startsWith('- ')) break
    items.push(unquoteYamlScalar(trimmed.slice(2)))
    i += 1
  }
  return { items, next: i }
}

export const parseSkillMarkdown = (raw: string): ParsedSkillMarkdown => {
  const { body, frontmatter } = readFrontmatterBlock(raw)
  const lines = frontmatter.split('\n')
  let name = ''
  let description = ''
  let toolIds: string[] = []
  let rules: string[] = []
  let references: string[] = []
  let inNessie = false

  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      i += 1
      continue
    }
    const indent = line.length - line.trimStart().length
    if (indent === 0) inNessie = false

    const colonIdx = trimmed.indexOf(':')
    if (colonIdx === -1) {
      i += 1
      continue
    }
    const key = trimmed.slice(0, colonIdx).trim()
    const rest = trimmed.slice(colonIdx + 1).trim()

    if (indent === 0 && key === 'nessie') {
      inNessie = true
      i += 1
      continue
    }
    if (indent === 0 && (key === 'name' || key === 'description')) {
      if (rest === '>' || rest === '|') {
        const folded = readFoldedBlock(lines, i + 1, 1)
        if (key === 'name') name = folded.value
        else description = folded.value
        i = folded.next
      } else {
        const value = unquoteYamlScalar(rest)
        if (key === 'name') name = value
        else description = value
        i += 1
      }
      continue
    }
    if (inNessie && (key === 'tools' || key === 'rules' || key === 'references')) {
      let values: string[] = []
      if (rest.startsWith('[') && rest.endsWith(']')) {
        values = parseInlineArray(rest)
        i += 1
      } else if (rest.length === 0) {
        const list = readYamlList(lines, i + 1, indent + 1)
        values = list.items
        i = list.next
      } else {
        i += 1
      }
      if (key === 'tools') toolIds = values
      else if (key === 'rules') rules = values
      else references = values
      continue
    }
    i += 1
  }

  if (!name) throw new SkillFileError('SKILL.md frontmatter is missing required field: name')
  if (!description) throw new SkillFileError('SKILL.md frontmatter is missing required field: description')
  if (!body) throw new SkillFileError('SKILL.md body instructions cannot be empty')
  if (name.length > SKILL_NAME_MAX) {
    throw new SkillFileError(`Skill name exceeds ${SKILL_NAME_MAX} characters`)
  }
  if (description.length > SKILL_DESCRIPTION_MAX) {
    throw new SkillFileError(`Skill description exceeds ${SKILL_DESCRIPTION_MAX} characters`)
  }
  if (new TextEncoder().encode(body).byteLength > SKILL_INSTRUCTIONS_MAX_BYTES) {
    throw new SkillFileError(`Skill instructions exceed ${SKILL_INSTRUCTIONS_MAX_BYTES} UTF-8 bytes`)
  }
  if (toolIds.length > SKILL_TOOL_IDS_MAX) {
    throw new SkillFileError(`Skill declares more than ${SKILL_TOOL_IDS_MAX} tools`)
  }
  if (rules.length > SKILL_RULES_MAX) {
    throw new SkillFileError(`Skill declares more than ${SKILL_RULES_MAX} rules`)
  }
  for (const rule of rules) {
    if (rule.length > SKILL_RULE_MAX_CHARS) {
      throw new SkillFileError(`Skill rule exceeds ${SKILL_RULE_MAX_CHARS} characters`)
    }
  }

  return { description, instructions: body, name, references, rules, toolIds }
}

const yamlQuote = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`

export const formatSkillMarkdown = (skill: {
  description: string
  instructions: string
  name: string
  references?: readonly string[]
  rules?: readonly string[]
  toolIds?: readonly string[]
}): string => {
  const lines = [
    '---',
    `name: ${yamlQuote(skill.name)}`,
    `description: ${yamlQuote(skill.description)}`,
  ]
  const hasTools = Boolean(skill.toolIds && skill.toolIds.length > 0)
  const hasRules = Boolean(skill.rules && skill.rules.length > 0)
  const hasRefs = Boolean(skill.references && skill.references.length > 0)
  if (hasTools || hasRules || hasRefs) {
    lines.push('nessie:')
    if (hasTools) {
      lines.push(`  tools: [${skill.toolIds!.map((id) => yamlQuote(id)).join(', ')}]`)
    }
    if (hasRules) {
      lines.push('  rules:')
      for (const rule of skill.rules!) lines.push(`    - ${yamlQuote(rule)}`)
    }
    if (hasRefs) {
      lines.push(`  references: [${skill.references!.map((ref) => yamlQuote(ref)).join(', ')}]`)
    }
  }
  lines.push('---', '', skill.instructions.trim(), '')
  return lines.join('\n')
}

const fileExtension = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot).toLowerCase()
}

const baseFilename = (name: string): string => {
  const parts = name.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts[parts.length - 1] ?? name
}

export const prepareSkillFolderImport = (
  input: { files?: readonly SkillImportFile[]; markdown?: string },
): PreparedSkillFolderImport => {
  const skippedFiles: Array<{ name: string; reason: string }> = []
  let skillMdBody = input.markdown
  const otherFiles: SkillImportFile[] = []

  for (const file of input.files ?? []) {
    const base = baseFilename(file.name)
    if (!skillMdBody && base.toLowerCase() === 'skill.md') {
      skillMdBody = file.body
      continue
    }
    otherFiles.push({ ...file, name: base })
  }

  if (!skillMdBody) {
    throw new SkillFileError('Import must include SKILL.md or pasted Markdown content')
  }

  const parsed = parseSkillMarkdown(skillMdBody)
  const references: SkillReferenceInput[] = []
  const seenNames = new Set<string>()

  for (const file of otherFiles) {
    const ext = fileExtension(file.name)
    const allowedMime = SKILL_TEXT_REFERENCE_EXTENSIONS.get(ext)
    if (!allowedMime) {
      skippedFiles.push({ name: file.name, reason: 'Scripts and non-text files are not imported' })
      continue
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file.name)) {
      skippedFiles.push({ name: file.name, reason: 'Invalid reference filename' })
      continue
    }
    if (new TextEncoder().encode(file.body).byteLength > SKILL_REFERENCE_MAX_BYTES) {
      skippedFiles.push({ name: file.name, reason: `Exceeds ${SKILL_REFERENCE_MAX_BYTES} bytes` })
      continue
    }
    if (seenNames.has(file.name)) {
      skippedFiles.push({ name: file.name, reason: 'Duplicate reference filename' })
      continue
    }
    if (references.length >= SKILL_REFERENCES_MAX) {
      skippedFiles.push({ name: file.name, reason: `Exceeds maximum of ${SKILL_REFERENCES_MAX} references` })
      continue
    }
    seenNames.add(file.name)
    references.push({ body: file.body, mimeType: allowedMime, name: file.name })
  }

  return { parsed, references, skippedFiles }
}

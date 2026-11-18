import {
  AGENT_PACKAGE_PORTRAIT_TYPES,
  AgentPackagePortraitStyleSchema,
  AgentPackageSchema,
  AgentPackageSkillSchema,
  agentPackageLead,
  type AgentPackage,
  type AgentPackageChecklist,
  type AgentPackagePortraitExtension,
  type AgentPackagePortraitStyle,
  type AgentPackageSkill,
} from '@nessie/schemas/agent-packages'

import { formatChecklistItemText, parseChecklistItemText } from '../agent-store/checks/item-text.js'

/*
 * A package as files (docs/standards/agent-templates.md → "As files and as a
 * ZIP"): one `package.json` for everything structured, and every text a
 * person reads and edits as a Markdown file of its own. Skill files and
 * pictures sit beside them and are not part of the package: `isSkillFile` and
 * `parsePortraitPath` tell them apart. This module never touches an archive.
 */

export const AGENT_PACKAGE_MANIFEST = 'package.json'
export const AGENT_PACKAGE_README = 'README.md'
export const AGENT_PACKAGE_INSTALL = 'INSTALL.md'
export const AGENT_PACKAGE_AFTER_IMPORT = 'IMPORT.md'
export const AGENT_PACKAGE_EXTENSION = '.nessie-agent.zip'

export type AgentPackageFile = { body: string; path: string }

/** A package that cannot be read, with every reason a person needs to fix it. */
export class AgentPackageError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems[0] ?? 'This is not an agent package.')
    this.name = 'AgentPackageError'
  }
}

export const agentInstructionsPath = (id: string): string => `agents/${id}/AGENTS.md`
export const agentPersonalityPath = (id: string): string => `agents/${id}/personality.md`
export const agentDocumentPath = (id: string, path: string): string => `agents/${id}/documents/${path}`
export const agentChecklistPath = (id: string, file: string): string => `agents/${id}/checklists/${file}`

const SKILL_FILE = /^skills\/([a-z][a-z0-9-]{0,79})\/(.+)$/u
const PORTRAIT_FILE = /^agents\/([a-z0-9-]{1,30})\/portrait\/([a-z-]+)\.(png|webp|jpg|jpeg)$/u
const SKILL_MANIFEST = 'skill.json'

/** A file of the ZIP that is a skill's: read by the skills' own reader, never as part of the package. */
export const isSkillFile = (path: string): boolean => SKILL_FILE.test(path)

/** A file in an agent's picture folder, whatever it is called. Whether it is a picture is `parsePortraitPath`'s. */
export const isInPortraitFolder = (path: string): boolean => /^agents\/[^/]+\/portrait\//u.test(path)

/** The agent, the style and the type a picture's path names; null when the path is not a picture's. */
export const parsePortraitPath = (path: string): {
  agentId: string; mime: string; style: AgentPackagePortraitStyle
} | null => {
  const match = PORTRAIT_FILE.exec(path)
  const style = AgentPackagePortraitStyleSchema.safeParse(match?.[2])
  if (!match || !style.success) return null
  const extension = (match[3] === 'jpeg' ? 'jpg' : match[3]) as AgentPackagePortraitExtension
  return { agentId: match[1] as string, mime: AGENT_PACKAGE_PORTRAIT_TYPES[extension], style: style.data }
}

export const portraitPath = (agentId: string, style: AgentPackagePortraitStyle, mime: string): string | null => {
  const extension = Object.entries(AGENT_PACKAGE_PORTRAIT_TYPES)
    .find(([, type]) => type === mime.split(';')[0]?.trim().toLowerCase())?.[0]
  return extension ? `agents/${agentId}/portrait/${style}.${extension}` : null
}

/** A file name from a title: lower-case words joined by hyphens, never empty. */
const fileSlug = (name: string): string => name.normalize('NFKD').toLowerCase()
  .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 60) || 'checklist'

/** Each checklist's file name in its agent's folder, the same for the same checklists every time. */
export const agentChecklistFiles = (checklists: readonly AgentPackageChecklist[]): string[] => {
  const taken = new Set<string>()
  return checklists.map((checklist) => {
    const base = fileSlug(checklist.name)
    let name = `${base}.md`
    for (let number = 2; taken.has(name); number += 1) name = `${base}-${number}.md`
    taken.add(name)
    return name
  })
}

const readme = (pkg: AgentPackage): string => {
  const lead = agentPackageLead(pkg)
  const others = pkg.agents.filter((agent) => agent.id !== pkg.lead)
  return [
    `# ${lead.name}`,
    '',
    pkg.summary,
    '',
    others.length > 0
      ? `${lead.name} works with ${others.map((agent) => agent.name).join(', ')}.`
      : `${lead.name} works alone.`,
    '',
    'This is a Nessie agent package.',
    '',
    '- `package.json`: the team. Who is in it, who hands work to whom, and each agent\'s job, settings, tools and '
      + 'model level.',
    '- `INSTALL.md`: what a person has to connect or supply before the agents work as they did.',
    '- `IMPORT.md`: what the lead does and talks through with the person who added it, schedules included.',
    '- `agents/<id>/AGENTS.md` and `personality.md`: an agent\'s instructions and manner.',
    '- `agents/<id>/documents/`: the documents it keeps.',
    '- `agents/<id>/checklists/`: its checklists. A `# name` line, then a `## step` for each step.',
    '- `agents/<id>/portrait/`: its picture, one file per style.',
    '- `skills/<slug>/`: the files of the skills the agents use.',
    '',
    'Upload it under Admin, Super users, Agent templates. This file is not read on upload.',
    '',
  ].join('\n')
}

/** The package's own files, in a stable order. Skill files and pictures are written by `skillFiles` and the archive. */
export const agentPackageFiles = (input: AgentPackage): AgentPackageFile[] => {
  const pkg = AgentPackageSchema.parse(input)
  const files: AgentPackageFile[] = []
  const agents = pkg.agents.map((agent) => {
    const { checklists, documents, instructions, personality, ...rest } = agent
    files.push({ body: `${instructions}\n`, path: agentInstructionsPath(agent.id) })
    if (personality) files.push({ body: `${personality}\n`, path: agentPersonalityPath(agent.id) })
    for (const document of documents ?? []) {
      files.push({ body: document.body, path: agentDocumentPath(agent.id, document.path) })
    }
    const names = agentChecklistFiles(checklists ?? [])
    for (const [index, checklist] of (checklists ?? []).entries()) {
      files.push({
        body: `${formatChecklistItemText({ ...checklist, description: checklist.description ?? null })}\n`,
        path: agentChecklistPath(agent.id, names[index] as string),
      })
    }
    return {
      ...rest,
      // The texts travel as files, so the manifest lists where each one is and what it is.
      ...(documents ? { documents: documents.map(({ path, role, title }) => ({ path, role, title })) } : {}),
      ...(checklists ? { checklists: names } : {}),
    }
  })
  const { afterImport, install, ...manifest } = pkg
  return [
    { body: `${JSON.stringify({ ...manifest, agents }, null, 2)}\n`, path: AGENT_PACKAGE_MANIFEST },
    { body: readme(pkg), path: AGENT_PACKAGE_README },
    ...(install ? [{ body: `${install}\n`, path: AGENT_PACKAGE_INSTALL }] : []),
    ...(afterImport ? [{ body: `${afterImport}\n`, path: AGENT_PACKAGE_AFTER_IMPORT }] : []),
    ...files,
  ]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The package a set of files describes. Every file must be one the manifest
 * accounts for: a text nobody listed is refused, never ignored, so nothing
 * rides in beside what the review shows.
 */
export const agentPackageFromFiles = (files: ReadonlyMap<string, string>): AgentPackage => {
  const raw = files.get(AGENT_PACKAGE_MANIFEST)
  if (raw === undefined) throw new AgentPackageError([`The package has no ${AGENT_PACKAGE_MANIFEST}.`])
  let manifest: unknown
  try {
    manifest = JSON.parse(raw)
  } catch {
    throw new AgentPackageError([`${AGENT_PACKAGE_MANIFEST} is not valid JSON.`])
  }
  if (!isRecord(manifest) || !Array.isArray(manifest.agents)) {
    throw new AgentPackageError([`${AGENT_PACKAGE_MANIFEST} does not list any agents.`])
  }

  const problems: string[] = []
  const expected = new Set([
    AGENT_PACKAGE_MANIFEST, AGENT_PACKAGE_README, AGENT_PACKAGE_INSTALL, AGENT_PACKAGE_AFTER_IMPORT,
  ])
  for (const name of ['install', 'afterImport']) {
    if (name in manifest) {
      problems.push(`Put the text of ${name === 'install' ? AGENT_PACKAGE_INSTALL : AGENT_PACKAGE_AFTER_IMPORT} `
        + `in its file, not in ${AGENT_PACKAGE_MANIFEST}.`)
    }
  }
  const read = (path: string): string | undefined => {
    expected.add(path)
    return files.get(path)
  }
  const agents = manifest.agents.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.id !== 'string') return entry
    const id = entry.id
    if ('instructions' in entry || 'personality' in entry) {
      problems.push(`Put ${id}'s instructions and personality in its Markdown files, not in `
        + `${AGENT_PACKAGE_MANIFEST}.`)
    }
    const instructions = read(agentInstructionsPath(id))
    if (instructions === undefined) problems.push(`${agentInstructionsPath(id)} is missing.`)
    const documents = !Array.isArray(entry.documents) ? entry.documents : entry.documents.map((listed: unknown) => {
      if (!isRecord(listed) || typeof listed.path !== 'string') return listed
      if ('body' in listed) problems.push(`Put ${id}'s document "${listed.path}" in its file, not in the manifest.`)
      const body = read(agentDocumentPath(id, listed.path))
      if (body === undefined) problems.push(`${agentDocumentPath(id, listed.path)} is missing.`)
      return { ...listed, body: body ?? '' }
    })
    const checklists = !Array.isArray(entry.checklists) ? entry.checklists : entry.checklists.map((file: unknown) => {
      if (typeof file !== 'string') return file
      const path = agentChecklistPath(id, file)
      const text = read(path)
      if (text === undefined) {
        problems.push(`${path} is missing.`)
        return file
      }
      const checklist = parseChecklistItemText(text)
      if (!checklist) {
        problems.push(`${path} is not a checklist: a "# name" line, then a "## step" line for each step.`)
        return file
      }
      return {
        name: checklist.name,
        ...(checklist.description ? { description: checklist.description } : {}),
        steps: checklist.steps,
      }
    })
    return {
      ...entry,
      ...(documents === undefined ? {} : { documents }),
      ...(checklists === undefined ? {} : { checklists }),
      instructions: instructions ?? '',
      personality: read(agentPersonalityPath(id)) ?? '',
    }
  })
  for (const path of files.keys()) {
    if (!expected.has(path)) problems.push(`${path} does not belong to anything in ${AGENT_PACKAGE_MANIFEST}.`)
  }
  if (problems.length > 0) throw new AgentPackageError(problems)

  const install = files.get(AGENT_PACKAGE_INSTALL)?.trim()
  const afterImport = files.get(AGENT_PACKAGE_AFTER_IMPORT)?.trim()
  const parsed = AgentPackageSchema.safeParse({
    ...manifest, agents, ...(install ? { install } : {}), ...(afterImport ? { afterImport } : {}),
  })
  if (!parsed.success) {
    throw new AgentPackageError(parsed.error.issues.map((issue) =>
      issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
  }
  return parsed.data
}

// --- Skills beside the package ------------------------------------------------

/** One skill as files: `skills/<slug>/skill.json` for what it is called, and its Markdown beside it. */
export const skillFiles = (skill: AgentPackageSkill): AgentPackageFile[] => {
  const { documents, ...described } = skill
  return [
    { body: `${JSON.stringify(described, null, 2)}\n`, path: `skills/${skill.slug}/${SKILL_MANIFEST}` },
    ...documents.map((document) => ({ body: document.body, path: `skills/${skill.slug}/${document.path}` })),
  ]
}

/** The skills a set of files holds, each read whole or refused with why. */
export const skillsFromFiles = (files: ReadonlyMap<string, string>): AgentPackageSkill[] => {
  const bySlug = new Map<string, Map<string, string>>()
  for (const [path, body] of files) {
    const match = SKILL_FILE.exec(path)
    if (!match) continue
    const slug = match[1] as string
    bySlug.set(slug, (bySlug.get(slug) ?? new Map<string, string>()).set(match[2] as string, body))
  }
  const problems: string[] = []
  const skills = [...bySlug].flatMap(([slug, skill]): AgentPackageSkill[] => {
    const raw = skill.get(SKILL_MANIFEST)
    let described: unknown
    try {
      described = raw === undefined ? undefined : JSON.parse(raw)
    } catch {
      described = undefined
    }
    if (!isRecord(described)) {
      problems.push(`skills/${slug}/${SKILL_MANIFEST} is missing or is not valid JSON.`)
      return []
    }
    const parsed = AgentPackageSkillSchema.safeParse({
      ...described,
      // The same order however the archive listed them: the skill's own page first, then its pages by path.
      documents: [...skill].filter(([path]) => path !== SKILL_MANIFEST).map(([path, body]) => ({ body, path }))
        .sort((left, right) => Number(right.path === 'SKILL.md') - Number(left.path === 'SKILL.md')
          || (left.path < right.path ? -1 : 1)),
    })
    if (!parsed.success) {
      problems.push(...parsed.error.issues.map((issue) => `skills/${slug}: ${issue.message}`))
      return []
    }
    if (parsed.data.slug !== slug) {
      problems.push(`skills/${slug}/${SKILL_MANIFEST} names another skill: "${parsed.data.slug}".`)
      return []
    }
    return [parsed.data]
  })
  if (problems.length > 0) throw new AgentPackageError(problems)
  return skills
}

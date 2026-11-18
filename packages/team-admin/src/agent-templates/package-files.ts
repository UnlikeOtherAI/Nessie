import { AgentPackageSchema, agentPackageLead, type AgentPackage } from '@nessie/schemas'

/*
 * A package as files (docs/standards/agent-templates.md → "The package"): one
 * `package.json` for everything structured, and each agent's two instruction
 * texts as the Markdown files a person reads and edits. The ZIP is these
 * files and nothing else; this module never touches an archive.
 */

export const AGENT_PACKAGE_MANIFEST = 'package.json'
export const AGENT_PACKAGE_README = 'README.md'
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

const readme = (pkg: AgentPackage): string => {
  const lead = agentPackageLead(pkg)
  const others = pkg.agents.filter((agent) => agent.id !== pkg.lead)
  return [
    `# ${lead.name}`,
    '',
    pkg.summary,
    '',
    'This is a Nessie agent package. `package.json` holds the team: who is in it, who hands work to whom, and '
      + 'each agent\'s job, tools and model level. Each agent\'s instructions are in `agents/<id>/AGENTS.md` and its '
      + 'personality in `agents/<id>/personality.md`.',
    '',
    others.length > 0
      ? `${lead.name} works with ${others.map((agent) => agent.name).join(', ')}.`
      : `${lead.name} works alone.`,
    '',
    'Upload it under Admin, Super users, Agent templates. This file is not read on upload.',
    '',
  ].join('\n')
}

/** The files a package is written as, in a stable order. */
export const agentPackageFiles = (input: AgentPackage): AgentPackageFile[] => {
  const pkg = AgentPackageSchema.parse(input)
  const manifest = {
    ...pkg,
    // The two texts travel as Markdown files, so the manifest lists everything else.
    agents: pkg.agents.map((agent) => {
      const rest: Record<string, unknown> = { ...agent }
      delete rest.instructions
      delete rest.personality
      return rest
    }),
  }
  return [
    { body: `${JSON.stringify(manifest, null, 2)}\n`, path: AGENT_PACKAGE_MANIFEST },
    { body: readme(pkg), path: AGENT_PACKAGE_README },
    ...pkg.agents.flatMap((agent) => [
      { body: `${agent.instructions}\n`, path: agentInstructionsPath(agent.id) },
      ...(agent.personality ? [{ body: `${agent.personality}\n`, path: agentPersonalityPath(agent.id) }] : []),
    ]),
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
  const expected = new Set([AGENT_PACKAGE_MANIFEST, AGENT_PACKAGE_README])
  const agents = manifest.agents.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.id !== 'string') return entry
    if ('instructions' in entry || 'personality' in entry) {
      problems.push(`Put ${entry.id}'s instructions and personality in its Markdown files, not in `
        + `${AGENT_PACKAGE_MANIFEST}.`)
    }
    const instructionsPath = agentInstructionsPath(entry.id)
    const personalityPath = agentPersonalityPath(entry.id)
    expected.add(instructionsPath).add(personalityPath)
    const instructions = files.get(instructionsPath)
    if (instructions === undefined) problems.push(`${instructionsPath} is missing.`)
    return { ...entry, instructions: instructions ?? '', personality: files.get(personalityPath) ?? '' }
  })
  for (const path of files.keys()) {
    if (!expected.has(path)) problems.push(`${path} does not belong to any agent in ${AGENT_PACKAGE_MANIFEST}.`)
  }
  if (problems.length > 0) throw new AgentPackageError(problems)

  const parsed = AgentPackageSchema.safeParse({ ...manifest, agents })
  if (!parsed.success) {
    throw new AgentPackageError(parsed.error.issues.map((issue) =>
      issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
  }
  return parsed.data
}

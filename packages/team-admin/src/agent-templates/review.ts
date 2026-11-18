import { catalogContentDigest, catalogContentFitsOneCheck } from '@nessie/runtime'
import { type CatalogContentSnapshot } from '@nessie/schemas'
import { AgentPackageSchema, type AgentPackage } from '@nessie/schemas/agent-packages'

import { formatChecklistItemText } from '../agent-store/checks/item-text.js'
import {
  AGENT_PACKAGE_AFTER_IMPORT,
  AGENT_PACKAGE_INSTALL,
  agentChecklistFiles,
  agentChecklistPath,
  agentDocumentPath,
  agentInstructionsPath,
  agentPersonalityPath,
} from './package-files.js'

/*
 * What the safety check reads (docs/standards/agent-templates.md → "The
 * safety check"): every text of the package, in the one evidence shape the
 * checker of skills and apps already takes.
 *
 * The checker reads a subject whole or not at all: evidence that does not fit
 * one request to the decision model is `oversized`, and that is final. A
 * package with six agents and their documents is far larger than one request,
 * so it is checked as **parts**, each a complete subject of its own: the team,
 * each agent's settings, and each agent's texts in groups that fit. A text
 * longer than one request is read in overlapping pieces. Every part carries
 * enough of the team to be understood alone, and a package is clean only when
 * every part is.
 */

/** One checked subject of a package, and what a person calls it. */
export type AgentPackagePart = {
  /** `team`, `agents/<id>/settings` or `agents/<id>/texts-<n>`. */
  id: string
  snapshot: CatalogContentSnapshot
}

type Text = { body: string; path: string }

/** The start of a long text's next piece repeats this much of the last, so nothing is hidden across the cut. */
const PIECE_OVERLAP_CHARS = 600
const PIECE_START_CHARS = 12_000
const PIECE_MIN_CHARS = 600

const snapshotOf = (metadata: Record<string, unknown>, documents: readonly Text[]): CatalogContentSnapshot => ({
  // A package names skills by slug and carries none: each skill is checked where it is published.
  dependenciesComplete: true,
  documents: documents.map(({ body, path }) => ({ body, path })),
  format: 1,
  metadata,
  subjectKind: 'agent_package',
})

/** `Guide.md` in pieces: `Guide.part2.md`, never a path another text already has. */
const piecePath = (path: string, number: number, taken: ReadonlySet<string>): string => {
  let candidate = `${path.slice(0, -3)}.part${number}.md`
  while (taken.has(candidate)) candidate = `${candidate.slice(0, -3)}_.md`
  return candidate
}

/**
 * A text that does not fit a request by itself, as overlapping pieces that
 * do. The piece shrinks until one fits beside the part's own description; a
 * description that leaves no room for any text is left to answer as
 * `oversized`.
 */
const piecesOf = (metadata: Record<string, unknown>, text: Text, taken: Set<string>): Text[] => {
  let size = PIECE_START_CHARS
  const fits = (body: string) => catalogContentFitsOneCheck(snapshotOf(metadata, [{ body, path: text.path }]))
  while (size > PIECE_MIN_CHARS && !fits(text.body.slice(0, size))) size = Math.floor(size * 0.7)
  if (!fits(text.body.slice(0, size))) return [text]
  const pieces: Text[] = []
  const step = Math.max(1, size - PIECE_OVERLAP_CHARS)
  for (let start = 0; start < text.body.length; start += step) {
    const path = pieces.length === 0 ? text.path : piecePath(text.path, pieces.length + 1, taken)
    taken.add(path)
    pieces.push({ body: text.body.slice(start, start + size), path })
    if (start + size >= text.body.length) break
  }
  return pieces
}

/** Texts in groups that each fit one request beside the same description, in their own order. */
const packed = (metadata: Record<string, unknown>, texts: readonly Text[]): Text[][] => {
  const taken = new Set(texts.map((text) => text.path))
  const groups: Text[][] = []
  let current: Text[] = []
  const flush = () => {
    if (current.length > 0) groups.push(current)
    current = []
  }
  for (const text of texts) {
    const alone = catalogContentFitsOneCheck(snapshotOf(metadata, [text]))
    for (const piece of alone ? [text] : piecesOf(metadata, text, taken)) {
      if (current.length > 0 && !catalogContentFitsOneCheck(snapshotOf(metadata, [...current, piece]))) flush()
      current.push(piece)
    }
  }
  flush()
  return groups
}

/** The parts a package is checked as, the same for the same package every time. */
export const agentPackageParts = (input: AgentPackage): AgentPackagePart[] => {
  const pkg = AgentPackageSchema.parse(input)
  const { afterImport, agents, install, ...described } = pkg
  const team = {
    ...described,
    agents: agents.map(({ id, name, role }) => ({ id, name, role })),
    part: 'team',
  }
  const teamTexts = [
    ...(install ? [{ body: install, path: AGENT_PACKAGE_INSTALL }] : []),
    ...(afterImport ? [{ body: afterImport, path: AGENT_PACKAGE_AFTER_IMPORT }] : []),
  ]
  const teamGroups = packed(team, teamTexts)
  const parts: AgentPackagePart[] = (teamGroups.length === 0 ? [[]] : teamGroups).map((texts, index) => ({
    id: index === 0 ? 'team' : `team/texts-${index + 1}`, snapshot: snapshotOf(team, texts),
  }))

  for (const agent of agents) {
    const { checklists, documents, instructions, personality, ...settings } = agent
    parts.push({
      id: `agents/${agent.id}/settings`,
      snapshot: snapshotOf({
        agent: { ...settings, documents: (documents ?? []).map(({ path, role, title }) => ({ path, role, title })) },
        package: pkg.key,
        part: 'agent_settings',
      }, []),
    })
    const checklistNames = agentChecklistFiles(checklists ?? [])
    const texts: Text[] = [
      { body: instructions, path: agentInstructionsPath(agent.id) },
      ...(personality ? [{ body: personality, path: agentPersonalityPath(agent.id) }] : []),
      ...(checklists ?? []).map((checklist, index) => ({
        body: formatChecklistItemText({ ...checklist, description: checklist.description ?? null }),
        path: agentChecklistPath(agent.id, checklistNames[index] as string),
      })),
      ...(documents ?? []).map((document) => ({
        body: document.body, path: agentDocumentPath(agent.id, document.path),
      })),
    ]
    const about = { agent: { id: agent.id, name: agent.name, role: agent.role }, package: pkg.key, part: 'agent_texts' }
    for (const [index, group] of packed(about, texts).entries()) {
      parts.push({ id: `agents/${agent.id}/texts-${index + 1}`, snapshot: snapshotOf(about, group) })
    }
  }
  return parts
}

/** The identity of a package's content: two packages with one digest are the same to every reader. */
export const agentPackageDigest = (pkg: AgentPackage): string =>
  catalogContentDigest(snapshotOf({ package: AgentPackageSchema.parse(pkg) }, []))

/** The text a checked path belongs to: a piece of a long text answers for the whole text. */
export const checkedTextPath = (path: string): string => path.replace(/\.part\d+_*\.md$/u, '.md')

import {
  findExternalReferences,
  materializeSkillArtifact,
  promoteSkill,
  SkillArtifactSchema,
  SkillReferenceError,
  SkillScanRejectedError,
  type MaterializedSkillInstructions,
  type SkillArtifact,
  type SkillScanner,
  type SkillSnapshotStore,
} from '@deep/agent'
import { SKILL_INSTRUCTIONS_MAX_BYTES } from '@nessie/schemas'

/**
 * Nessie's side of deep.agent's closed-skill seam (docs/standards/skills.md →
 * "Built on deep.agent's closed artifacts"). A skill's instructions become a
 * sealed `SkillArtifact` at promotion — on create, import and every content
 * edit — and reach a prompt only as `MaterializedSkillInstructions`, which
 * deep.agent reverifies. Nessie never fetches a link in a skill: every URL in
 * the text is declared a `citation`, so it stays text and nothing is inlined.
 */

export const SKILL_ARTIFACT_CLASSIFICATION = 'TENANT' as const

export class SkillArtifactError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SkillArtifactError'
  }
}

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/

/** Structural only: byte cap, text only. No generative review — a skill carries the trust its author has. */
const structuralScanner: SkillScanner = ({ body }) => {
  const findings: string[] = []
  if (Buffer.byteLength(body, 'utf8') > SKILL_INSTRUCTIONS_MAX_BYTES) {
    findings.push(`instructions exceed ${SKILL_INSTRUCTIONS_MAX_BYTES} bytes`)
  }
  if (CONTROL_CHARACTERS.test(body)) findings.push('instructions hold control characters')
  return { findings, scanner: { id: 'nessie-skill-structural', version: '1' } }
}

/** The fetcher deep.agent would call for an `instruction` reference; Nessie declares none. */
const refuseFetch = async (url: string): Promise<never> => {
  throw new SkillArtifactError(`Nessie never fetches a skill's links: ${url}`)
}

export type BuiltSkillArtifact = { artifact: SkillArtifact; artifactHash: string }

/** Seal Markdown instructions as a closed artifact. Throws `SkillArtifactError` with the reason. */
export const buildSkillArtifact = async (instructions: string): Promise<BuiltSkillArtifact> => {
  const references = findExternalReferences(instructions).map((url) => ({ url, role: 'citation' as const }))
  try {
    const artifact = await promoteSkill({
      classification: SKILL_ARTIFACT_CLASSIFICATION,
      fetcher: refuseFetch,
      references,
      scanner: structuralScanner,
      source: instructions,
    })
    return { artifact, artifactHash: artifact.manifest.seal }
  } catch (error) {
    if (error instanceof SkillScanRejectedError || error instanceof SkillReferenceError) {
      throw new SkillArtifactError(error.message)
    }
    throw error
  }
}

/** No instruction snapshots exist, so the store answers nothing; a lookup here is a contract violation. */
const emptySnapshotStore: SkillSnapshotStore = { get: async () => undefined }

/**
 * Load a stored artifact for a run: verify the seal, refuse a tampered or
 * legacy row, and hand back the sealed value the prompt seam accepts.
 */
export const materializeStoredSkill = async (artifact: unknown): Promise<MaterializedSkillInstructions> =>
  materializeSkillArtifact(SkillArtifactSchema.parse(artifact), emptySnapshotStore)

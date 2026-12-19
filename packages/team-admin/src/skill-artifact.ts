import { createHash } from 'node:crypto'
import {
  ClosedSkillArtifactSchema,
  findSkillExternalUrls,
  type ClosedSkillArtifact,
} from '@nessie/schemas'

export class SkillArtifactError extends Error {
  readonly code: 'EXTERNAL_URL_DISALLOWED' | 'ARTIFACT_TAMPERED'

  constructor(code: 'EXTERNAL_URL_DISALLOWED' | 'ARTIFACT_TAMPERED', message: string) {
    super(message)
    this.name = 'SkillArtifactError'
    this.code = code
  }
}

export const sha256Hex = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex')

/**
 * Computes the exact manifest seal `@deep/agent`'s `hashSkillArtifact` computes
 * so artifacts sealed in `@nessie/team-admin` verify bit-for-bit in `worker`.
 */
export const computeClosedSkillArtifactHash = (artifact: ClosedSkillArtifact): string => {
  const canonical = JSON.stringify({
    classification: artifact.classification,
    manifest: {
      snapshots: Object.fromEntries(
        Object.entries(artifact.manifest.snapshots).sort(([a], [b]) => a.localeCompare(b)),
      ),
      sourceHash: artifact.manifest.sourceHash,
    },
    snapshots: [...artifact.snapshots]
      .sort((a, b) => a.url.localeCompare(b.url))
      .map((snapshot) => ({
        fetchedAt: snapshot.fetchedAt,
        finalUrl: snapshot.finalUrl,
        hash: snapshot.hash,
        scan: { findings: [...snapshot.scan.findings], passed: snapshot.scan.passed },
        url: snapshot.url,
      })),
  })
  return sha256Hex(canonical)
}

/**
 * Seals instruction text into a closed v2 SkillArtifact compatible with
 * `@deep/agent`'s `loadSkillArtifact` and `materializeSkillArtifact`.
 * Fails closed if the source contains any external http(s) URL.
 */
export const sealClosedSkillArtifact = (
  instructions: string,
  classification: ClosedSkillArtifact['classification'] = 'TENANT',
): { artifact: ClosedSkillArtifact; artifactHash: string } => {
  const externalUrls = findSkillExternalUrls(instructions)
  if (externalUrls.length > 0) {
    throw new SkillArtifactError(
      'EXTERNAL_URL_DISALLOWED',
      `Skill instructions contain undeclared external URL(s): ${externalUrls.join(', ')}`,
    )
  }

  const artifact = ClosedSkillArtifactSchema.parse({
    classification,
    manifest: {
      snapshots: {},
      sourceHash: sha256Hex(instructions),
    },
    snapshots: [],
    source: instructions,
  })
  return { artifact, artifactHash: computeClosedSkillArtifactHash(artifact) }
}

/** Re-verifies a stored artifact and its recorded hash (fail-closed on any tamper). */
export const verifyStoredSkillArtifact = (
  rawArtifact: unknown,
  expectedArtifactHash: string,
): ClosedSkillArtifact => {
  const parsed = ClosedSkillArtifactSchema.safeParse(rawArtifact)
  if (!parsed.success) {
    throw new SkillArtifactError('ARTIFACT_TAMPERED', 'Stored skill artifact is malformed')
  }
  const artifact = parsed.data
  if (sha256Hex(artifact.source) !== artifact.manifest.sourceHash) {
    throw new SkillArtifactError('ARTIFACT_TAMPERED', 'Skill artifact source hash mismatch')
  }
  if (Object.keys(artifact.manifest.snapshots).length !== artifact.snapshots.length) {
    throw new SkillArtifactError('ARTIFACT_TAMPERED', 'Skill artifact snapshot manifest mismatch')
  }
  const computedHash = computeClosedSkillArtifactHash(artifact)
  if (computedHash !== expectedArtifactHash) {
    throw new SkillArtifactError('ARTIFACT_TAMPERED', 'Skill artifact seal hash mismatch')
  }
  return artifact
}

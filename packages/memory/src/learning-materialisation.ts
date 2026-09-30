import { contentHash, procedureBundleHash, type LearningOutput, type MemoryRevision } from '@remember-ninja/learning'

type Materialised = Extract<LearningOutput<'materialise'>, { status: 'materialised' }>
export const LEARNING_GUIDANCE_MARKER = '[Version-pinned learned guidance]\n'

/** Proof ancestors never become instructions, even when an older server returned their bodies. */
export const materialisedLearningUnits = (bundle: Materialised): MemoryRevision[] => {
  const available = new Map([bundle.revision, ...bundle.dependencies].map(revision => [revision.revisionId, revision]))
  const ordered = [bundle.revision]
  const seen = new Set([bundle.revision.revisionId])
  for (let index = 0; index < ordered.length; index += 1) {
    const revision = ordered[index]!
    if (contentHash(revision.markdown) !== revision.canonicalHash
      || procedureBundleHash(revision) !== revision.bundleHash) {
      throw new Error('learning_materialisation_hash_mismatch')
    }
    for (const dependency of revision.manifest?.dependencies ?? []) {
      if (dependency.role !== 'instruction') continue
      const unit = available.get(dependency.revision)
      if (dependency.family !== 'remember' || !unit || unit.recordId !== dependency.id
        || unit.canonicalHash !== dependency.canonicalHash) throw new Error('learning_materialisation_dependency_missing')
      if (!seen.has(unit.revisionId)) { seen.add(unit.revisionId); ordered.push(unit) }
    }
  }
  return ordered
}

/** One complete rendering for execution and independent evaluation; canonical bytes stay ephemeral. */
export const renderLearningMaterialisations = (bundles: readonly Materialised[]): string | null => bundles.length
  ? LEARNING_GUIDANCE_MARKER + bundles.map(bundle => {
    const [root, ...dependencies] = materialisedLearningUnits(bundle)
    return [`Revision ${root!.revisionId}; bundle ${root!.bundleHash}.`,
      `Applicability: ${root!.applicability}`, root!.markdown,
      ...dependencies.map(dependency => `Required revision ${dependency.revisionId}:\n${dependency.markdown}`),
    ].join('\n\n')
  }).join('\n\n') : null

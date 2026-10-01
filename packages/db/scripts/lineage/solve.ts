/** Offline metadata proposals from reviewed extractors; serving imports no solver or write capability. */
export type LineageOwner = Readonly<{ organizationId: string; teamId: string }>
export type LineageAudience = 'inherited' | 'team' | Readonly<{ userId: string }>
export type LineageRoot = Readonly<{
  kind: 'canonical_real_team' | 'unique_legacy_inverse' | 'original_source_receipt'
  owner: LineageOwner
  proofDigest: string
}>
export type LineageReason = 'ROOT_UNPROVEN' | 'OWNER_CONFLICT' | 'SOURCE_MISSING'
  | 'SOURCE_QUARANTINED' | 'SOURCE_PROVENANCE_UNPROVEN' | 'PARENT_EQUATION_REFUSED'
  | 'PRIVATE_AUDIENCE_NOT_PRESERVED' | 'PRIVATE_SOURCE_CONFLICT'
export type LineageRow = Readonly<{
  key: string
  revisionDigest: string
  roots: readonly LineageRoot[]
  audience: LineageAudience
  /** Existing owner fields constrain a result; they never establish root evidence. */
  ownerConstraint?: Readonly<{ organizationId: string | null; teamId: string | null }>
  /** Present structural/source targets, captured only through registered typed paths. */
  sources: readonly string[]
  refusals: readonly LineageReason[]
}>
export type LineageDecision = Readonly<{
  key: string; revisionDigest: string; component: readonly string[]
  disposition: 'eligible' | 'quarantine'
  owner: LineageOwner | null; privateUserId: string | null
  reasons: readonly LineageReason[]; rootProofDigests: readonly string[]
}>
type Component = {
  keys: string[]; sources: Set<number>; roots: LineageRoot[]; audiences: LineageAudience[]
  constraints: Array<NonNullable<LineageRow['ownerConstraint']>>
  reasons: Set<LineageReason>
}
type Outcome = { owner: LineageOwner | null; privateUserId: string | null
  reasons: Set<LineageReason>; proofs: Set<string> }
const hash = /^[0-9a-f]{64}$/
const ownerKey = (owner: LineageOwner) => JSON.stringify([owner.organizationId, owner.teamId])

/** Iterative SCC condensation accepts large rooted cycles without recursive stack growth. */
const components = (rows: ReadonlyMap<string, LineageRow>): { groups: Component[]; byKey: Map<string, number> } => {
  const order: string[] = [], seen = new Set<string>(), reverse = new Map<string, string[]>()
  for (const row of rows.values()) {
    for (const source of row.sources) {
      if (rows.has(source)) {
        const referring = reverse.get(source) ?? []
        referring.push(row.key); reverse.set(source, referring)
      }
    }
    if (seen.has(row.key)) continue
    const stack: Array<{ key: string; index: number }> = [{ key: row.key, index: 0 }]
    seen.add(row.key)
    while (stack.length) {
      const frame = stack[stack.length - 1]!, references = rows.get(frame.key)!.sources
      const source = references[frame.index++]
      if (source !== undefined) {
        if (rows.has(source) && !seen.has(source)) { seen.add(source); stack.push({ key: source, index: 0 }) }
      } else { order.push(frame.key); stack.pop() }
    }
  }
  const groups: Component[] = [], byKey = new Map<string, number>()
  for (const key of order.reverse()) {
    if (byKey.has(key)) continue
    const index = groups.length, group: Component = {
      keys: [], sources: new Set(), roots: [], audiences: [], constraints: [], reasons: new Set(),
    }
    const stack = [key]
    byKey.set(key, index)
    while (stack.length) {
      const current = stack.pop()!, row = rows.get(current)!
      group.keys.push(current); group.roots.push(...row.roots); group.audiences.push(row.audience)
      if (row.ownerConstraint) group.constraints.push(row.ownerConstraint)
      for (const reason of row.refusals) group.reasons.add(reason)
      for (const referring of reverse.get(current) ?? []) {
        if (!byKey.has(referring)) { byKey.set(referring, index); stack.push(referring) }
      }
    }
    group.keys.sort(); groups.push(group)
  }
  for (const [key, row] of rows) {
    const group = groups[byKey.get(key)!]!
    for (const source of row.sources) {
      const target = byKey.get(source)
      if (target === undefined) group.reasons.add('SOURCE_MISSING')
      else if (target !== byKey.get(key)) group.sources.add(target)
    }
  }
  return { groups, byKey }
}

/** One owner and preserved private audience are conjunctive across every source, including cycles. */
export const solveHistoricalLineage = (input: readonly LineageRow[]): readonly LineageDecision[] => {
  const rows = new Map<string, LineageRow>()
  for (const row of input) {
    if (!row.key || rows.has(row.key) || !hash.test(row.revisionDigest)
      || row.roots.some((root) => !hash.test(root.proofDigest) || !root.owner.organizationId || !root.owner.teamId)
      || (typeof row.audience === 'object' && !row.audience.userId)) {
      throw new Error('The frozen offline lineage snapshot is invalid.')
    }
    rows.set(row.key, row)
  }
  const { groups, byKey } = components(rows)
  const outcomes = new Map<number, Outcome>(), dependents = new Map<number, number[]>()
  const unresolved = groups.map((group) => group.sources.size), ready: number[] = []
  for (let index = 0; index < groups.length; index += 1) {
    if (!unresolved[index]) ready.push(index)
    for (const source of groups[index]!.sources) {
      const referring = dependents.get(source) ?? []
      referring.push(index); dependents.set(source, referring)
    }
  }
  for (let cursor = 0; cursor < ready.length; cursor += 1) {
    const index = ready[cursor]!, group = groups[index]!, reasons = new Set(group.reasons)
    const owners = new Map<string, LineageOwner>(), users = new Set<string>(), proofs = new Set<string>()
    for (const root of group.roots) { owners.set(ownerKey(root.owner), root.owner); proofs.add(root.proofDigest) }
    for (const audience of group.audiences) if (typeof audience === 'object') users.add(audience.userId)
    for (const source of group.sources) {
      const outcome = outcomes.get(source)!
      if (outcome.reasons.size || !outcome.owner) reasons.add('SOURCE_QUARANTINED')
      if (outcome.owner) owners.set(ownerKey(outcome.owner), outcome.owner)
      if (outcome.privateUserId) users.add(outcome.privateUserId)
      for (const proof of outcome.proofs) proofs.add(proof)
    }
    if (!owners.size) reasons.add('ROOT_UNPROVEN')
    if (owners.size > 1) reasons.add('OWNER_CONFLICT')
    const owner = owners.size === 1 ? [...owners.values()][0]! : null
    if (owner && group.constraints.some((constraint) =>
      (constraint.organizationId !== null && constraint.organizationId !== owner.organizationId)
      || (constraint.teamId !== null && constraint.teamId !== owner.teamId))) reasons.add('OWNER_CONFLICT')
    if (users.size > 1) reasons.add('PRIVATE_SOURCE_CONFLICT')
    if (users.size && group.audiences.includes('team')) reasons.add('PRIVATE_AUDIENCE_NOT_PRESERVED')
    outcomes.set(index, { owner,
      privateUserId: users.size === 1 ? [...users][0]! : null, reasons, proofs })
    for (const dependent of dependents.get(index) ?? []) {
      unresolved[dependent] = unresolved[dependent]! - 1
      if (!unresolved[dependent]) ready.push(dependent)
    }
  }
  if (outcomes.size !== groups.length) throw new Error('The condensed offline lineage is incomplete.')
  const frozen = groups.map((group, index) => {
    const result = outcomes.get(index)!
    return { component: Object.freeze([...group.keys]), reasons: Object.freeze([...result.reasons].sort()),
      proofs: Object.freeze([...result.proofs].sort()) }
  })
  return Object.freeze([...rows.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).map((row) => {
    const index = byKey.get(row.key)!, result = outcomes.get(index)!, eligible = !result.reasons.size
    const retained = frozen[index]!
    return Object.freeze({ key: row.key, revisionDigest: row.revisionDigest,
      component: retained.component, disposition: eligible ? 'eligible' as const : 'quarantine' as const,
      owner: eligible ? Object.freeze({ ...result.owner! }) : null,
      privateUserId: eligible ? result.privateUserId : null,
      reasons: retained.reasons, rootProofDigests: retained.proofs })
  }))
}

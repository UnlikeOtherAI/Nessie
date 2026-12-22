import {
  AGENT_STORE_LIMITS,
  agentStoreItemGroup,
  type AgentStoreAudience,
  type AgentStoreDraftBody,
  type AgentStoreFinding,
  type AgentStoreInventory,
  type AgentStoreItemGroup,
  type AgentStoreListingFields,
  type AgentStoreVersionItem,
} from '@nessie/schemas'

/**
 * The publish flow's shaping: what is ticked when the screen opens, the body
 * that starts a preparation, the two sentences under the groups, and how an
 * item's row and its findings are ordered. Everything here is pure; the gate
 * itself is the server's, read from the version.
 */

// ─── Step 1 ─────────────────────────────────────────────────────────────────

export type PublishSelection = {
  checklistIds: ReadonlySet<string>
  documentIds: ReadonlySet<string>
  memoryIds: ReadonlySet<string>
  picture: boolean
  pictureAffirmed: boolean
  scheduleIds: ReadonlySet<string>
}

export type PublishForm = {
  audience: AgentStoreAudience
  listing: AgentStoreListingFields
  selection: PublishSelection
  showPublisher: boolean
}

/**
 * What is ticked when step 1 opens: every procedure, template, example and
 * experience document, everything it learned, its checklists and the schedules
 * that can travel. Knowledge documents and the picture start unticked.
 */
export const initialPublishForm = (
  inventory: AgentStoreInventory,
  audiences: readonly AgentStoreAudience[],
): PublishForm => ({
  audience: audiences.includes(inventory.listing.audience) ? inventory.listing.audience : audiences[0] ?? 'team',
  listing: {
    category: inventory.listing.category,
    changeNote: null,
    description: inventory.listing.description,
    name: inventory.listing.name,
    role: inventory.listing.role,
    summary: inventory.listing.summary,
  },
  selection: {
    checklistIds: new Set(inventory.checklists.map((entry) => entry.id)),
    documentIds: new Set(
      inventory.documents.filter((entry) => entry.selectable && entry.defaultOn).map((entry) => entry.id),
    ),
    memoryIds: new Set(inventory.memories.map((entry) => entry.id)),
    picture: false,
    pictureAffirmed: false,
    scheduleIds: new Set(inventory.schedules.filter((entry) => entry.selectable).map((entry) => entry.id)),
  },
  showPublisher: inventory.listing.showPublisher,
})

export type PublishFormProblem =
  | 'name'
  | 'summary'
  | 'description'
  | 'changeNote'
  | 'picture'

/** What a listing's own words still need; the same rule before it is prepared and while it is reviewed. */
export const listingProblems = (listing: AgentStoreListingFields, version: number): PublishFormProblem[] => {
  const problems: PublishFormProblem[] = []
  if (listing.name.trim().length === 0) problems.push('name')
  if (listing.summary.trim().length === 0) problems.push('summary')
  if (listing.description.trim().length === 0) problems.push('description')
  if (version >= 2 && (listing.changeNote ?? '').trim().length === 0) problems.push('changeNote')
  return problems
}

/** What stops "Prepare for publishing". The server refuses the same things; this only says so sooner. */
export const publishFormProblems = (form: PublishForm, nextVersion: number): PublishFormProblem[] => [
  ...listingProblems(form.listing, nextVersion),
  ...(form.selection.picture && !form.selection.pictureAffirmed ? ['picture' as const] : []),
]

export const publishDraftBody = (form: PublishForm): AgentStoreDraftBody => ({
  audience: form.audience,
  listing: {
    category: form.listing.category,
    changeNote: (form.listing.changeNote ?? '').trim() || null,
    description: form.listing.description.trim(),
    name: form.listing.name.trim(),
    role: form.listing.role.trim(),
    summary: form.listing.summary.trim(),
  },
  selection: {
    checklistIds: [...form.selection.checklistIds],
    documentIds: [...form.selection.documentIds],
    memoryIds: [...form.selection.memoryIds],
    picture: form.selection.picture,
    pictureAffirmed: form.selection.picture && form.selection.pictureAffirmed,
    scheduleIds: [...form.selection.scheduleIds],
  },
  // A byline is a public listing's; narrower audiences already know who published it.
  showPublisher: form.audience === 'global' && form.showPublisher,
})

export type SharingCounts = {
  checklists: number
  documents: number
  learned: number
  schedules: number
}

export const sharingCounts = (selection: PublishSelection): SharingCounts => ({
  checklists: selection.checklistIds.size,
  documents: selection.documentIds.size,
  learned: selection.memoryIds.size,
  schedules: selection.scheduleIds.size,
})

export const FIELD_LIMITS = {
  changeNote: 500,
  description: AGENT_STORE_LIMITS.descriptionChars,
  name: AGENT_STORE_LIMITS.nameChars,
  role: AGENT_STORE_LIMITS.roleChars,
  summary: AGENT_STORE_LIMITS.summaryChars,
} as const

// ─── Step 2 ─────────────────────────────────────────────────────────────────

/** What a row's mark says, most pressing first. */
export type PublishItemMark = 'busy' | 'unprepared' | 'fix' | 'decide' | 'clean' | 'excluded'

export const publishItemMark = (item: AgentStoreVersionItem): PublishItemMark => {
  if (!item.included) return 'excluded'
  if (item.state === 'pending' || item.state === 'checking') return 'busy'
  if (item.state === 'unprepared') return 'unprepared'
  if (item.findings.some((finding) => finding.requirement === 'fix')) return 'fix'
  if (item.findings.some((finding) => finding.requirement === 'decide' && finding.decision === null)) return 'decide'
  return 'clean'
}

const MARK_ORDER: Record<PublishItemMark, number> = {
  busy: 3, clean: 4, decide: 2, excluded: 5, fix: 0, unprepared: 1,
}

/** Rows with something to fix come first within their group, then by the item's own position. */
export const orderPublishItems = (items: readonly AgentStoreVersionItem[]): AgentStoreVersionItem[] =>
  [...items].sort((left, right) =>
    MARK_ORDER[publishItemMark(left)] - MARK_ORDER[publishItemMark(right)] || left.position - right.position)

export type PublishItemGroup = { group: AgentStoreItemGroup; items: AgentStoreVersionItem[] }

const STEP_TWO_GROUPS: readonly AgentStoreItemGroup[] = [
  'listing', 'instructions', 'documents', 'learned', 'checklists', 'schedules',
]

export const groupPublishItems = (items: readonly AgentStoreVersionItem[]): PublishItemGroup[] =>
  STEP_TWO_GROUPS
    .map((group) => ({
      group,
      items: orderPublishItems(items.filter((item) => agentStoreItemGroup(item.kind) === group)),
    }))
    .filter((entry) => entry.items.length > 0)

const REQUIREMENT_ORDER: Record<AgentStoreFinding['requirement'], number> = { decide: 1, fix: 0, note: 2 }

/** Findings most pressing first, then in reading order. */
export const orderFindings = <TFinding extends AgentStoreFinding>(findings: readonly TFinding[]): TFinding[] =>
  [...findings].sort((left, right) =>
    REQUIREMENT_ORDER[left.requirement] - REQUIREMENT_ORDER[right.requirement] || left.start - right.start)

/** The catalogue key of a detector's sentence: dots and hyphens are the catalogue's separators. */
export const findingKey = (detector: string): string => detector.replace(/[.-]/g, '_')

/**
 * Who is reading a finding's sentence: the publisher, in whose organisation
 * the names are; a reviewer at Nessie; or a reader of the published listing.
 */
export type FindingVoice = 'publisher' | 'reviewer' | 'reader'

/** The two sentences that say "your organisation", which is true only for the publisher. */
const OWN_ORGANISATION_DETECTORS: ReadonlySet<string> = new Set(['private.identifier', 'private.possible'])

/**
 * The catalogue key of a detector's sentence for the person reading it. For
 * anybody but the publisher the organisation is "the publisher's", and a
 * reader of the listing is never shown the name that matched.
 */
export const findingSentenceKey = (detector: string, voice: FindingVoice = 'publisher'): string =>
  voice !== 'publisher' && OWN_ORGANISATION_DETECTORS.has(detector)
    ? `${findingKey(detector)}_${voice}`
    : findingKey(detector)

/** What changes when an item is read, so a re-checked item is re-fetched. */
export const itemRevision = (item: AgentStoreVersionItem): string =>
  [item.state, item.included ? 'in' : 'out', item.edited ? 'edited' : 'prepared', ...item.findings.map(
    (finding) => `${finding.id}${finding.decision ? ':kept' : ''}`,
  )].join('|')

/** The first item worth a publisher's eyes: something to fix, then to decide, else the first row. */
export const firstItemToRead = (groups: readonly PublishItemGroup[]): string | null => {
  const all = groups.flatMap((entry) => entry.items)
  const pressing = orderPublishItems(all)[0]
  return pressing?.id ?? null
}

export const removedTotal = (removed: AgentStoreVersionItem['removed']): number =>
  removed.people + removed.organisations + removed.links + removed.numbers + removed.other

/** The passage a finding is about, with a little of what surrounds it. */
export const passage = (text: string, start: number, end: number): string => {
  const from = Math.max(0, start - 80)
  const to = Math.min(text.length, end + 80)
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`
}

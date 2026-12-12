import { z } from 'zod'

import { EntityCardSchema, ObjectKindSchema, type ObjectKind } from './entity-ref.js'

/**
 * The shared search's wire contract: one request, one ranked list of admitted
 * cards, and coverage that says, per kind, whether it was searched
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * Coverage is stated per kind and per source, never per result, so it says
 * nothing about a row the viewer may not read.
 */
export const SEARCH_KINDS = [
  'ticket', 'message', 'document', 'channel', 'project', 'person', 'agent', 'app', 'memory', 'mail_message',
  'mail_thread', 'crm_record',
] as const satisfies readonly ObjectKind[]

export type SearchKind = (typeof SEARCH_KINDS)[number]

export const SearchKindSchema = z.enum(SEARCH_KINDS)

export const isSearchKind = (kind: ObjectKind): kind is SearchKind =>
  (SEARCH_KINDS as readonly ObjectKind[]).includes(kind)

/** `lexical` is words only; `hybrid` fuses the vector arm wherever a kind has one. */
export const ENTITY_SEARCH_MODES = ['lexical', 'hybrid'] as const
export const EntitySearchModeSchema = z.enum(ENTITY_SEARCH_MODES)
export type EntitySearchMode = z.infer<typeof EntitySearchModeSchema>

export const ENTITY_SEARCH_QUERY_MIN = 2
export const ENTITY_SEARCH_QUERY_MAX = 200
export const ENTITY_SEARCH_LIMIT_DEFAULT = 20
export const ENTITY_SEARCH_LIMIT_MAX = 50
/** Per-kind cap when several kinds are searched, so one dense kind cannot fill the page. */
export const ENTITY_SEARCH_PER_KIND_DEFAULT = 8
/** How deep one kind can be paged, in admitted rows. */
export const ENTITY_SEARCH_MAX_DEPTH = 200

const kindsParameter = z.string().max(400).transform((value, context) => {
  const kinds = [...new Set(value.split(',').map((kind) => kind.trim()).filter(Boolean))]
  const parsed: SearchKind[] = []
  for (const kind of kinds) {
    const result = SearchKindSchema.safeParse(kind)
    if (!result.success) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: `Unknown search kind: ${kind}` })
      return z.NEVER
    }
    parsed.push(result.data)
  }
  if (parsed.length === 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Name at least one kind, or leave kinds out' })
    return z.NEVER
  }
  return parsed
})

/** `GET /api/v1/messaging/search`. `kinds` is a comma-separated list; a `cursor` continues one kind only. */
export const EntitySearchQuerySchema = z.object({
  query: z.string().trim().min(ENTITY_SEARCH_QUERY_MIN).max(ENTITY_SEARCH_QUERY_MAX),
  mode: EntitySearchModeSchema.default('lexical'),
  kinds: kindsParameter.optional(),
  limit: z.coerce.number().int().min(1).max(ENTITY_SEARCH_LIMIT_MAX).optional(),
  perKind: z.coerce.number().int().min(1).max(ENTITY_SEARCH_LIMIT_MAX).optional(),
  cursor: z.string().min(1).max(2000).optional(),
}).strict().superRefine((value, context) => {
  if (value.cursor && value.kinds?.length !== 1) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['cursor'], message: 'A cursor continues exactly one kind' })
  }
})
export type EntitySearchQuery = z.infer<typeof EntitySearchQuerySchema>

/** Where in the thing the matched words are. A custom field passage names its field in `label`. */
export const SEARCH_PASSAGE_FIELDS = [
  'title', 'body', 'comment', 'custom_field', 'external_key', 'name', 'description', 'subject', 'email', 'role',
] as const

export const SearchPassageSchema = z.object({
  text: z.string().max(400),
  field: z.enum(SEARCH_PASSAGE_FIELDS),
  label: z.string().max(120).nullable(),
}).strict()
export type SearchPassage = z.infer<typeof SearchPassageSchema>
export type SearchPassageField = SearchPassage['field']

export type SearchKindCapability = {
  authority: 'local' | 'remote'
  arms: readonly ('words' | 'meaning' | 'exact')[]
  fields: readonly SearchPassageField[]
}

/** Published in docs/standards/search.md; held to every generator's passages by test. */
export const SEARCH_KIND_CAPABILITIES: Readonly<Record<SearchKind, SearchKindCapability>> = {
  ticket: { authority: 'local', arms: ['words', 'meaning', 'exact'],
    fields: ['title', 'body', 'comment', 'custom_field', 'external_key'] },
  message: { authority: 'local', arms: ['words', 'meaning', 'exact'], fields: ['body'] },
  document: { authority: 'local', arms: ['words', 'meaning', 'exact'], fields: ['title', 'body'] },
  channel: { authority: 'local', arms: ['words', 'exact'], fields: ['name', 'description'] },
  project: { authority: 'local', arms: ['words', 'exact'], fields: ['name', 'description'] },
  person: { authority: 'local', arms: ['words', 'exact'], fields: ['name', 'email'] },
  agent: { authority: 'local', arms: ['words', 'exact'], fields: ['name', 'role'] },
  app: { authority: 'local', arms: ['words', 'exact'], fields: ['name', 'description'] },
  memory: { authority: 'local', arms: ['words', 'meaning', 'exact'], fields: ['body'] },
  mail_message: { authority: 'local', arms: ['words', 'meaning', 'exact'], fields: ['subject', 'body'] },
  mail_thread: { authority: 'remote', arms: ['words', 'exact'], fields: ['body'] },
  crm_record: { authority: 'remote', arms: ['words', 'exact'], fields: ['name'] },
}

export const EntitySearchHitSchema = z.object({
  card: EntityCardSchema,
  /** Null when the match came from meaning rather than words, or when the content may not be quoted. */
  passage: SearchPassageSchema.nullable(),
  /** The query named this thing exactly: its id, its reference or its external key. */
  exact: z.boolean(),
}).strict()
export type EntitySearchHit = z.infer<typeof EntitySearchHitSchema>

/** One account or mailbox of a remote kind, named as the viewer knows it. */
export const SearchSourceCoverageSchema = z.object({
  label: z.string().max(200),
  state: z.enum(['searched', 'timed_out', 'partial', 'unavailable']),
}).strict()
export type SearchSourceCoverage = z.infer<typeof SearchSourceCoverageSchema>

export const SEARCH_NOT_OFFERED_REASONS = ['outside_search', 'section_disabled', 'not_requested'] as const

const sources = z.array(SearchSourceCoverageSchema).max(50).optional()

/**
 * - `searched`: every admitted match was eligible; zero hits means nothing in this kind.
 * - `partial`: some hits, but the kind cannot promise completeness (an authority that cannot admit inside
 *   its own query, or some of its sources failed).
 * - `timed_out` / `unavailable`: a remote authority that answered too late or not at all; no hits.
 * - `not_connected`: the viewer has nothing of this kind connected.
 * - `not_offered`: outside this search, the section is off for the viewer, or the request left it out.
 * `more` is true only when a further admitted row exists. There are no counts.
 */
export const SearchCoverageEntrySchema = z.discriminatedUnion('state', [
  z.object({ kind: ObjectKindSchema, state: z.literal('searched'), more: z.boolean(), sources }).strict(),
  z.object({
    kind: ObjectKindSchema, state: z.literal('partial'), more: z.boolean(),
    reason: z.enum(['remote_admission', 'some_sources']), sources,
  }).strict(),
  z.object({ kind: ObjectKindSchema, state: z.literal('timed_out'), sources }).strict(),
  z.object({
    kind: ObjectKindSchema, state: z.literal('unavailable'),
    /** A local generator fault, reported without its internal error details. */
    reason: z.literal('search_failed').optional(),
    sources,
  }).strict(),
  z.object({ kind: ObjectKindSchema, state: z.literal('not_connected') }).strict(),
  z.object({ kind: ObjectKindSchema, state: z.literal('not_offered'), reason: z.enum(SEARCH_NOT_OFFERED_REASONS) }).strict(),
])
export type SearchCoverageEntry = z.infer<typeof SearchCoverageEntrySchema>

export const EntitySearchResponseSchema = z.object({
  query: z.string(),
  mode: EntitySearchModeSchema,
  /** Admitted cards, best first across kinds; exact matches lead. */
  hits: z.array(EntitySearchHitSchema).max(ENTITY_SEARCH_LIMIT_MAX),
  /** One entry for every `ObjectKind`, in `OBJECT_KINDS` order. */
  coverage: z.array(SearchCoverageEntrySchema),
  /** Continues a one-kind request that has more; bound to this viewer and this request. */
  next: z.string().nullable(),
}).strict()
export type EntitySearchResponse = z.infer<typeof EntitySearchResponseSchema>

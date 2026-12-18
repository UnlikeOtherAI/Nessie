import { emailAddressPattern, httpUrlPattern, type MemoryCardSlot, type MemoryKind } from '@nessie/schemas'

import type { ThoughtMemoryCategory, ThoughtMemoryType } from './capture.js'
import type { SaveCheck } from './save-check.js'
import { validateProcedureMarkdown } from '@remember-ninja/learning'

type Queryable = { query: (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[] }> }

/**
 * Where one learned memory goes, decided without a model
 * (docs/plans/2026-10-02-memory-gating-and-learning.md → "Kinds of memory,
 * and who each is for"). The model's one consolidation answer says what a
 * candidate is; this file decides, deterministically, whether that answer may
 * widen it.
 */

/** A memory kind as the existing thought columns store it. */
export const filingForKind = (
  kind: MemoryKind,
): { memoryCategory: ThoughtMemoryCategory; memoryType: ThoughtMemoryType } => {
  switch (kind) {
    case 'preference':
      return { memoryCategory: 'preference', memoryType: 'semantic' }
    case 'experience':
      return { memoryCategory: 'fact', memoryType: 'episodic' }
    case 'procedure':
    case 'template':
    case 'example':
      return { memoryCategory: 'fact', memoryType: 'procedural' }
    case 'decision':
      return { memoryCategory: 'intent', memoryType: 'semantic' }
    case 'knowledge':
      return { memoryCategory: 'fact', memoryType: 'semantic' }
  }
}

/** The kind an answer in the older vocabulary meant. */
export const kindForCategory = (category: ThoughtMemoryCategory): MemoryKind => {
  switch (category) {
    case 'preference':
      return 'preference'
    case 'intent':
    case 'reason':
      return 'decision'
    case 'constraint':
    case 'fact':
      return 'knowledge'
  }
}

/** Only how to do a thing — a procedure, template or example — is ever the whole team's. */
export const isWidenableKind = (kind: MemoryKind): boolean =>
  kind === 'procedure' || kind === 'template' || kind === 'example'

export type ClassifiedCandidate = {
  content: string
  generalised?: string | null
  kind: MemoryKind
  namesPrivate?: boolean
  usableInFrontOfOthers?: boolean
}

/**
 * The text a shared agent's candidate would be shared with the team as, or
 * null when it stays with its source: a widenable kind the classifier called
 * usable in front of others and naming nothing private is shared as it is;
 * one it generalised is shared only as the generalised text, never the
 * original. Any doubt — a missing answer included — stays with the source.
 */
export const teamShareableText = (candidate: ClassifiedCandidate): string | null => {
  if (!isWidenableKind(candidate.kind)) return null
  const text = candidate.usableInFrontOfOthers === true && candidate.namesPrivate === false
    ? candidate.content : candidate.generalised?.trim() || null
  return text && validateProcedureMarkdown(text, candidate.kind as 'procedure' | 'template' | 'example').length === 0
    ? text : null
}

const EMAIL = emailAddressPattern()
const URL = httpUrlPattern()
const NUMBER = /\d[\d.,]*/gu
const WORD = /[\p{L}\p{N}][\p{L}\p{N}_-]*/gu
const CAPITALISED = /^(\p{Lu}[\p{Ll}\p{Lu}]+|\p{Lu}{2,})$/u

const normaliseNumber = (value: string): string => value.replace(/[.,]+$/u, '').replace(/,/gu, '')

/** A number worth recognising: more than one digit, or a decimal ("1.2M" → "1.2"). */
const significantNumber = (value: string): boolean => {
  const normal = normaliseNumber(value)
  return normal.replace(/\D/gu, '').length >= 2 || normal.includes('.')
}

const hasLetterAndDigit = (value: string): boolean => /\p{L}/u.test(value) && /\p{N}/u.test(value)

/**
 * Every name, number, address and identifier the private source holds: each
 * part of the people's names, the room's and the project's names as they are,
 * and from the conversation's own words every e-mail address, link, number,
 * mixed letter-and-digit identifier ("INV-2041", "Q3") and capitalised word
 * that does not merely start a sentence — the customers and products it
 * touched.
 */
export const privateSourceIdentifiers = (input: {
  /** The people the run touched: each part of a name counts. */
  people: readonly (string | null | undefined)[]
  /** The room and project: a name counts as a whole ("Q3 Close", not "close"). */
  places: readonly (string | null | undefined)[]
  texts: readonly string[]
}): ReadonlySet<string> => {
  const identifiers = new Set<string>()
  for (const name of input.people) {
    for (const word of (name ?? '').match(WORD) ?? []) {
      if (word.length >= 3) identifiers.add(word.toLowerCase())
    }
  }
  for (const place of input.places) {
    const words = (place ?? '').match(WORD) ?? []
    if (words.length > 0) identifiers.add(words.join(' ').toLowerCase())
  }
  for (const text of input.texts) {
    for (const email of text.match(EMAIL) ?? []) identifiers.add(email.toLowerCase())
    for (const url of text.match(URL) ?? []) identifiers.add(url.toLowerCase())
    for (const number of text.match(NUMBER) ?? []) {
      if (significantNumber(number)) identifiers.add(normaliseNumber(number))
    }
    for (const sentence of text.split(/(?<=[.!?:;])\s+|\n+/u)) {
      const words = sentence.match(WORD) ?? []
      words.forEach((word, index) => {
        if (hasLetterAndDigit(word)) identifiers.add(word.toLowerCase())
        else if (index > 0 && word.length >= 3 && CAPITALISED.test(word)) identifiers.add(word.toLowerCase())
      })
    }
  }
  return identifiers
}

/**
 * The plain, non-model check every widening passes: refuse a text that still
 * contains any name, number, address or identifier taken from the private
 * source. Refused means the memory stays with its source.
 */
export const mentionsPrivateSource = (text: string, identifiers: ReadonlySet<string>): boolean => {
  const lowered = text.toLowerCase()
  const wordList = (text.match(WORD) ?? []).map((word) => word.toLowerCase())
  const words = new Set(wordList)
  const phrase = ` ${wordList.join(' ')} `
  const numbers = new Set((text.match(NUMBER) ?? []).map(normaliseNumber))
  for (const identifier of identifiers) {
    if (identifier.includes('@') || identifier.includes('://')) {
      if (lowered.includes(identifier)) return true
    } else if (/^[\d.]+$/u.test(identifier)) {
      if (numbers.has(identifier)) return true
    } else if (identifier.includes(' ')) {
      if (phrase.includes(` ${identifier} `)) return true
    } else if (words.has(identifier)) {
      return true
    }
  }
  return false
}

/** The kind a stored thought was filed as, for rows from before the kind was recorded too. */
export const HELD_MEMORY_KIND_SQL = (table: string): string => `COALESCE(
  ${table}.metadata->>'kind', ${table}.metadata->'learning'->>'kind', CASE
    WHEN ${table}.memory_type = 'episodic' THEN 'experience'
    WHEN ${table}.memory_type = 'procedural' THEN 'procedure'
    WHEN ${table}.memory_category = 'preference' THEN 'preference'
    WHEN ${table}.memory_category IN ('intent','reason') THEN 'decision'
    ELSE 'knowledge' END)`

/** Two memories about two people are never one, however alike: "prefers calls" of one says nothing of the other. */
export const SAME_SUBJECT_SQL = (table: string, subject: string): string => `(
  ${subject}::text IS NULL OR ${table}.metadata->>'subject_user_id' IS NULL
    OR ${table}.metadata->>'subject_user_id' = ${subject}::text)`

/** A learned memory repeating one already held: the same thing said again. */
export const DUPLICATE_SIMILARITY = 0.95
/** A learned memory about the same thing, said differently: the newer replaces it. */
export const SUPERSEDE_SIMILARITY = 0.85

export type MemoryMerge =
  | { action: 'insert' }
  | { action: 'update'; thoughtId: string }
  | { action: 'supersede'; thoughtId: string }

const aboutKey = (value: unknown): string =>
  typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : ''

/**
 * How a new memory meets what its audience already holds, by the stored
 * embedding and a threshold — no model call. Nearly the same vector is a
 * repeat, which updates the memory it repeats; a close one about the same
 * thing (same kind, same "about") is a newer statement, which supersedes the
 * older; anything else is new. A person's card slot is keyed: a new value for
 * the slot always supersedes the old one.
 */
export const decideMemoryMerge = async (
  db: Queryable,
  input: {
    about: string | null
    audienceId: string
    audienceType: string
    cardSlot: MemoryCardSlot | null
    embedding: readonly number[] | null
    embeddingModel: string
    kind: MemoryKind
    organizationId: string
    teamId: string
    supersedes?: readonly string[]
    /** Held memories already judged to be about something else, however near their wording. */
    apart?: readonly string[]
    /** The agent this is filed for: what a person told another agent is that agent's to follow. */
    agentId?: string
    /** Who the new memory is about, when it is about a person. */
    subjectUserId?: string | null
  },
): Promise<MemoryMerge> => {
  if (input.audienceType === 'team') throw new Error('Team practices require a reviewed revision.')
  if (input.supersedes?.length) {
    const named = await db.query(`SELECT id FROM thoughts
      WHERE id = ANY($1::uuid[]) AND organization_id = $2::uuid AND team_id = $3::uuid
        AND audience_type = $4::"ThoughtAudienceType" AND audience_id = $5::uuid AND deleted_at IS NULL
      ORDER BY id LIMIT 1`,
    [input.supersedes, input.organizationId, input.teamId, input.audienceType, input.audienceId])
    const held = named.rows[0] as { id: string } | undefined
    if (held) return { action: 'supersede', thoughtId: held.id }
  }
  if (input.cardSlot) {
    const slot = await db.query(
      `SELECT id FROM thoughts
       WHERE organization_id = $1::uuid AND team_id = $2::uuid AND deleted_at IS NULL
         AND audience_type = $3::"ThoughtAudienceType" AND audience_id = $4::uuid
         AND metadata->>'card_slot' = $5
       ORDER BY created_at DESC LIMIT 1`,
      [input.organizationId, input.teamId, input.audienceType, input.audienceId, input.cardSlot],
    )
    const held = slot.rows[0] as { id: string } | undefined
    if (held) return { action: 'supersede', thoughtId: held.id }
  }
  if (!input.embedding || input.embedding.length === 0) return { action: 'insert' }
  const nearest = await db.query(
    `SELECT id, metadata, 1 - (embedding <=> $5::vector) AS similarity
     FROM thoughts
     WHERE organization_id = $1::uuid AND team_id = $2::uuid AND deleted_at IS NULL
       AND audience_type = $3::"ThoughtAudienceType" AND audience_id = $4::uuid
       -- The same run can produce a similar episode and method. Only compare like kinds.
       AND ${HELD_MEMORY_KIND_SQL('thoughts')} = $7
       AND embedding IS NOT NULL AND embedding_model = $6 AND id <> ALL($8::uuid[])
       AND ${SAME_SUBJECT_SQL('thoughts', '$9')}
       AND (audience_type <> 'user' OR metadata->>'memory_origin' IS DISTINCT FROM 'agent_memory_save'
         OR EXISTS (SELECT 1 FROM runs saving_run WHERE saving_run.id::text = thoughts.metadata->>'source_run_id'
           AND saving_run.agent_id::text = $10::text))
     ORDER BY embedding <=> $5::vector
     LIMIT 1`,
    [input.organizationId, input.teamId, input.audienceType, input.audienceId,
      `[${input.embedding.join(',')}]`, input.embeddingModel, input.kind, input.apart ?? [],
      input.subjectUserId ?? null, input.agentId ?? null],
  )
  type Nearest = { id: string; metadata: Record<string, unknown> | null; similarity: number }
  const row = nearest.rows[0] as Nearest | undefined
  if (!row) return { action: 'insert' }
  const similarity = Number(row.similarity)
  if (similarity >= DUPLICATE_SIMILARITY) return { action: 'update', thoughtId: row.id }
  const sameThing = similarity >= SUPERSEDE_SIMILARITY
    && (row.metadata?.['kind'] ?? input.kind) === input.kind
    && aboutKey(row.metadata?.['about']) !== ''
    && aboutKey(row.metadata?.['about']) === aboutKey(input.about)
  return sameThing ? { action: 'supersede', thoughtId: row.id } : { action: 'insert' }
}

/** Whether the memory is still held, keeping **Forget** and any replacement off it until the transaction ends. */
export const lockHeldMemory = async (db: Queryable, thoughtId: string): Promise<boolean> =>
  (await db.query('SELECT 1 FROM thoughts WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE', [thoughtId]))
    .rows.length > 0

/**
 * The repeat Jev was sure of (`checkConsolidationWrites`), or null when the
 * thresholds above should decide. A wording far from the held one can say the
 * same, and one close enough to pass for a repeat can say something else
 * ("within 3 days", "within 5 days"; `apart` above), which no distance tells.
 * Nothing is retired on Jev's word: the run's own extraction names what a new
 * memory replaces, having read the conversation. The check ran before the
 * filing transaction, so a memory retired since then no longer counts.
 */
export const mergeFromCheck = async (db: Queryable, check: SaveCheck | null): Promise<MemoryMerge | null> =>
  check?.sameAs && await lockHeldMemory(db, check.sameAs) ? { action: 'update', thoughtId: check.sameAs } : null

/** A repeat refreshes the memory it repeats instead of piling up beside it. */
export const refreshRepeatedMemory = async (
  db: Queryable,
  input: { importance: number; runId: string; thoughtId: string },
): Promise<void> => {
  await db.query(
    `UPDATE thoughts
     SET importance = GREATEST(importance, $2),
         metadata = COALESCE(metadata, '{}'::jsonb)
           || jsonb_build_object(
             'repeat_count', COALESCE((metadata->>'repeat_count')::int, 1) + 1,
             'last_repeated_run_id', $3::text,
             'repeat_run_ids', COALESCE(metadata->'repeat_run_ids', '[]'::jsonb) || to_jsonb($3::text)),
         updated_at = now()
     WHERE id = $1::uuid AND audience_type IS DISTINCT FROM 'team' AND deleted_at IS NULL
       AND metadata->>'source_run_id' IS DISTINCT FROM $3::text
       AND metadata->>'last_repeated_run_id' IS DISTINCT FROM $3::text
       AND NOT COALESCE(metadata->'repeat_run_ids' ? $3::text, false)`,
    [input.thoughtId, input.importance, input.runId],
  )
}

/** A newer statement takes the older one out of every active read, keeping the link. */
export const supersedeMemory = async (
  db: Queryable,
  input: { supersededBy: string; thoughtId: string },
): Promise<void> => {
  await db.query(
    `UPDATE thoughts
     SET deleted_at = now(),
         metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('superseded_by', $2::text),
         updated_at = now()
     WHERE id = $1::uuid AND audience_type IS DISTINCT FROM 'team' AND deleted_at IS NULL`,
    [input.thoughtId, input.supersededBy],
  )
}

/**
 * Conditions on a stored memory that more than one reader asks, as SQL. Each
 * takes the table's name in the query and the parameters to compare with.
 */

/** The kind a stored thought was filed as, for rows from before the kind was recorded too. */
export const HELD_MEMORY_KIND_SQL = (table: string): string => `COALESCE(
  ${table}.metadata->>'kind', ${table}.metadata->'learning'->>'kind', CASE
    WHEN ${table}.memory_type = 'episodic' THEN 'experience'
    WHEN ${table}.memory_type = 'procedural' THEN 'procedure'
    WHEN ${table}.memory_category = 'preference' THEN 'preference'
    WHEN ${table}.memory_category IN ('intent','reason') THEN 'decision'
    ELSE 'knowledge' END)`

/**
 * Two memories about two people are never one, however alike: "prefers calls"
 * of one says nothing of the other, and one about nobody is not the same as one
 * a person is remembered by. `subject` is the person, '' for nobody, and NULL
 * when the writer cannot tell; `memory_save` never records one. What is filed
 * as a person's own is about them already.
 */
export const SAME_SUBJECT_SQL = (table: string, subject: string): string => `(${subject}::text IS NULL
  OR ${table}.audience_type = 'user' OR ${table}.metadata->>'memory_origin' = 'agent_memory_save'
  OR COALESCE(${table}.metadata->>'subject_user_id', '') = ${subject}::text)`

/** What a person told one agent is that agent's to follow, and it is read back through the conversation it was said in. */
export const TOLD_HERE_SQL = (table: string, agent: string, channel: string): string => `(${table}.audience_type <> 'user'
  OR ${table}.metadata->>'memory_origin' IS DISTINCT FROM 'agent_memory_save'
  OR (${table}.metadata->>'source_channel_id' = ${channel}::text
    AND EXISTS (SELECT 1 FROM runs saving_run WHERE saving_run.id::text = ${table}.metadata->>'source_run_id'
      AND saving_run.agent_id::text = ${agent}::text)))`

/** Not kept out of every recall (`isSuppressedMemory`): what no run is told is never "already remembered". */
export const NOT_SUPPRESSED_SQL = (table: string): string => `(
  ${table}.metadata->>'suppressed' IS DISTINCT FROM 'true'
  AND ${table}.metadata->>'suppressionState' IS DISTINCT FROM 'suppressed'
  AND ${table}.metadata->>'remember_pending_failure' IS NULL)`

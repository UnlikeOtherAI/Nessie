-- Natural-language queries (e.g. "Prepare a client dossier for Horak a.s.")
-- often name a new entity not present in a generalised procedure or template.
-- websearch_to_tsquery AND-joins every token, which returns zero lexical hits
-- whenever one entity word is absent. Keep strict full-AND matches ranked
-- strictly first, preserve explicit websearch negation (-term), quoted phrases,
-- explicit OR, single-word and UUID queries, and otherwise admit candidates
-- matching at least two distinct non-stopword English lexemes.
CREATE OR REPLACE FUNCTION public.thought_lexical_matches(
  vec tsvector,
  query_text text
) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  WITH parsed AS (
    SELECT
      websearch_to_tsquery('english', query_text) AS strict_q,
      tsvector_to_array(to_tsvector('english', query_text)) AS q_lexemes
  )
  SELECT CASE
    WHEN numnode(strict_q) = 0 THEN false
    WHEN vec @@ strict_q THEN true
    WHEN strict_q::text ~ '[!|]'
      OR query_text ~ '"'
      OR query_text ~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
      OR COALESCE(array_length(q_lexemes, 1), 0) < 2
    THEN false
    ELSE (
      SELECT count(*) >= 2
      FROM unnest(q_lexemes) AS l
      WHERE vec @@ ('''' || replace(replace(l, E'\\', E'\\\\'), '''', '''''') || '''')::tsquery
    )
  END
  FROM parsed;
$$;

CREATE OR REPLACE FUNCTION public.match_thoughts_in_scopes(query_embedding public.vector, query_text text, match_org_id uuid, audience_types text[], audience_ids uuid[], current_audience_type public."ThoughtAudienceType", current_audience_id uuid, running_agent_id uuid, match_threshold double precision, match_limit integer, match_team_id uuid) RETURNS TABLE(id uuid, content text, content_hash text, owner_id text, owner_type text, organization_id uuid, project_id uuid, team_id uuid, channel_id uuid, thread_id uuid, visibility text, sensitivity_tier text, importance double precision, metadata jsonb, created_at timestamp with time zone, similarity double precision)
    LANGUAGE sql STABLE
    AS $$
  WITH scope_set AS MATERIALIZED (
    SELECT
      s.atype::"ThoughtAudienceType" AS audience_type,
      s.aid AS audience_id
    FROM unnest(audience_types, audience_ids) AS s(atype, aid)
    WHERE thought_audience_compatible_with_output(
      s.atype::"ThoughtAudienceType", s.aid, current_audience_type, current_audience_id, match_org_id
    )
  ),
  accessible_thoughts AS (
    SELECT
      t.id,
      t.content,
      t.content_hash,
      t.owner_id,
      t.owner_type::text AS owner_type,
      t.organization_id,
      t.project_id,
      t.team_id,
      t.channel_id,
      t.thread_id,
      t.visibility::text AS visibility,
      t.sensitivity_tier::text AS sensitivity_tier,
      t.importance,
      t.metadata,
      t.created_at,
      t.embedding,
      t.search_vector,
      t.last_accessed_at,
      (
        1.0
        + 0.05 * LEAST(1.0, ln(1.0 + t.applied_count + t.passed_count) / ln(11.0))
        - 0.05 * t.failed_count::float8 / (t.applied_count + t.passed_count + t.failed_count + 1)
      ) AS use_prior
    FROM "thoughts" AS t
    CROSS JOIN LATERAL (
      SELECT
        resolve_thought_audience_type(
          t.audience_type,
          t.visibility,
          t.owner_type,
          t.owner_id,
          t.user_id,
          t.organization_id,
          t.project_id,
          t.team_id,
          t.channel_id
        ) AS audience_type,
        resolve_thought_audience_id(
          t.audience_id,
          resolve_thought_audience_type(
            t.audience_type,
            t.visibility,
            t.owner_type,
            t.owner_id,
            t.user_id,
            t.organization_id,
            t.project_id,
            t.team_id,
            t.channel_id
          ),
          t.organization_id,
          t.project_id,
          t.team_id,
          t.channel_id,
          t.user_id,
          t.owner_type,
          t.owner_id
        ) AS audience_id
    ) AS resolved
    JOIN scope_set AS ss
      ON ss.audience_type = resolved.audience_type
     AND ss.audience_id = resolved.audience_id
    WHERE t.organization_id = match_org_id
      AND t.deleted_at IS NULL
      AND (t.team_id = match_team_id OR (t.team_id IS NULL AND EXISTS (
        SELECT 1 FROM projects AS p
        WHERE p.id = t.project_id
          AND (p.team_id = match_team_id OR (p.team_id IS NULL AND EXISTS (
            SELECT 1 FROM teams AS tm WHERE tm.project_id = p.id AND tm.id = match_team_id
          )))
      )))
      AND resolved.audience_type IS NOT NULL
      AND resolved.audience_id IS NOT NULL
      AND (
        t.private_to_agent_id IS NULL
        OR t.private_to_agent_id = running_agent_id
      )
  ),
  search_query_raw AS (
    SELECT
      websearch_to_tsquery('english', query_text) AS strict_q,
      tsvector_to_array(to_tsvector('english', query_text)) AS q_lexemes
  ),
  search_query AS (
    SELECT
      strict_q,
      q_lexemes,
      COALESCE(array_length(q_lexemes, 1), 0) AS term_count,
      (
        numnode(strict_q) > 0
        AND strict_q::text !~ '[!|]'
        AND query_text !~ '"'
        AND query_text !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
        AND COALESCE(array_length(q_lexemes, 1), 0) >= 2
      ) AS can_relax,
      CASE
        WHEN numnode(strict_q) > 0
          AND strict_q::text !~ '[!|]'
          AND query_text !~ '"'
          AND query_text !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
          AND COALESCE(array_length(q_lexemes, 1), 0) >= 2
        THEN (
          SELECT string_agg(
            '''' || replace(replace(l, E'\\', E'\\\\'), '''', '''''') || '''',
            ' | '
          )::tsquery
          FROM unnest(q_lexemes) AS l
        )
        ELSE NULL::tsquery
      END AS relaxed_q
    FROM search_query_raw
  ),
  semantic_candidates AS (
    SELECT
      t.id,
      t.content,
      t.content_hash,
      t.owner_id,
      t.owner_type,
      t.organization_id,
      t.project_id,
      t.team_id,
      t.channel_id,
      t.thread_id,
      t.visibility,
      t.sensitivity_tier,
      t.importance,
      t.metadata,
      t.created_at,
      t.last_accessed_at,
      t.use_prior,
      1 - (t.embedding <=> query_embedding) AS semantic_similarity
    FROM accessible_thoughts AS t
    WHERE t.embedding IS NOT NULL
      AND 1 - (t.embedding <=> query_embedding) > match_threshold
    ORDER BY semantic_similarity DESC, t.created_at DESC
    LIMIT GREATEST(match_limit * 5, 25)
  ),
  semantic_ranked AS (
    SELECT
      sc.*,
      ROW_NUMBER() OVER (ORDER BY sc.semantic_similarity DESC, sc.created_at DESC) AS semantic_rank
    FROM semantic_candidates AS sc
  ),
  lexical_candidates AS (
    SELECT
      t.id,
      t.content,
      t.content_hash,
      t.owner_id,
      t.owner_type,
      t.organization_id,
      t.project_id,
      t.team_id,
      t.channel_id,
      t.thread_id,
      t.visibility,
      t.sensitivity_tier,
      t.importance,
      t.metadata,
      t.created_at,
      t.last_accessed_at,
      t.use_prior,
      CASE
        WHEN t.search_vector @@ sq.strict_q THEN 1.0 + ts_rank_cd(t.search_vector, sq.strict_q, 32)
        ELSE (
          (
            SELECT count(*)::float8 / sq.term_count::float8
            FROM unnest(sq.q_lexemes) AS l
            WHERE t.search_vector @@ ('''' || replace(replace(l, E'\\', E'\\\\'), '''', '''''') || '''')::tsquery
          ) * ts_rank_cd(t.search_vector, sq.relaxed_q, 32)
        )
      END AS lexical_similarity
    FROM accessible_thoughts AS t
    CROSS JOIN search_query AS sq
    WHERE numnode(sq.strict_q) > 0
      AND (
        t.search_vector @@ sq.strict_q
        OR (
          sq.can_relax
          AND t.search_vector @@ sq.relaxed_q
          AND (
            SELECT count(*) >= 2
            FROM unnest(sq.q_lexemes) AS l
            WHERE t.search_vector @@ ('''' || replace(replace(l, E'\\', E'\\\\'), '''', '''''') || '''')::tsquery
          )
        )
      )
    ORDER BY lexical_similarity DESC, t.created_at DESC
    LIMIT GREATEST(match_limit * 5, 25)
  ),
  lexical_ranked AS (
    SELECT
      lc.*,
      ROW_NUMBER() OVER (ORDER BY lc.lexical_similarity DESC, lc.created_at DESC) AS lexical_rank
    FROM lexical_candidates AS lc
  ),
  fused AS (
    SELECT
      COALESCE(sr.id, lr.id) AS id,
      COALESCE(sr.content, lr.content) AS content,
      COALESCE(sr.content_hash, lr.content_hash) AS content_hash,
      COALESCE(sr.owner_id, lr.owner_id) AS owner_id,
      COALESCE(sr.owner_type, lr.owner_type) AS owner_type,
      COALESCE(sr.organization_id, lr.organization_id) AS organization_id,
      COALESCE(sr.project_id, lr.project_id) AS project_id,
      COALESCE(sr.team_id, lr.team_id) AS team_id,
      COALESCE(sr.channel_id, lr.channel_id) AS channel_id,
      COALESCE(sr.thread_id, lr.thread_id) AS thread_id,
      COALESCE(sr.visibility, lr.visibility) AS visibility,
      COALESCE(sr.sensitivity_tier, lr.sensitivity_tier) AS sensitivity_tier,
      COALESCE(sr.importance, lr.importance) AS importance,
      COALESCE(sr.metadata, lr.metadata) AS metadata,
      COALESCE(sr.created_at, lr.created_at) AS created_at,
      COALESCE(sr.use_prior, lr.use_prior, 1.0) AS use_prior,
      COALESCE(1.0 / (60 + sr.semantic_rank), 0.0)
        + COALESCE(1.0 / (60 + lr.lexical_rank), 0.0) AS rrf_score,
      1.0 / (
        1.0
        + (
          EXTRACT(
            EPOCH FROM (
              now()
              - COALESCE(
                sr.last_accessed_at,
                lr.last_accessed_at,
                sr.created_at,
                lr.created_at
              )
            )
          ) / 86400.0
        ) * 0.01
      ) AS recency_score
    FROM semantic_ranked AS sr
    FULL OUTER JOIN lexical_ranked AS lr
      ON sr.id = lr.id
  )
  SELECT
    id,
    content,
    content_hash,
    owner_id,
    owner_type,
    organization_id,
    project_id,
    team_id,
    channel_id,
    thread_id,
    visibility,
    sensitivity_tier,
    importance,
    metadata,
    created_at,
    rrf_score * use_prior * (0.95 + 0.05 * recency_score) AS similarity
  FROM fused
  ORDER BY similarity DESC, created_at DESC
  LIMIT match_limit;
$$;

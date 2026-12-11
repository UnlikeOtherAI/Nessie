-- The selected team inside a person's thought search
-- (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, "Memory (T3)").
--
-- The Thoughts API ranked a limited set, marked it accessed and logged it as
-- recalled, and only then dropped what was not the selected team's, so a
-- memory of another team, or of none, could take a place in the ranking and
-- receive an access update and a recall row. These overloads take the team and
-- admit it inside the candidate set, before any ordering or limit: only an
-- eligible row can be ranked, returned, marked accessed or logged.
--
-- A thought is its team's as `thoughtInTeamSql` (packages/memory/src/scopes.ts)
-- says: the team it was stamped with, exactly; an unstamped thought is its
-- project's team's, or the team whose root that project is; a thought with
-- neither is no team's. No team selected admits nothing. Team selection grants
-- no audience: `scoped_thought_candidates`'s audience rules still decide first.
--
-- Expand only. Each ranking body below is the existing function's body with the
-- team-scoped candidate set swapped in, so the ranking formula is unchanged.
-- The old signatures stay for the previous release's replicas during the deploy
-- swap; a later migration drops them once no release calls them.

CREATE FUNCTION public.scoped_thought_candidates_in_team(match_org_id uuid, match_user_id uuid, output_audience_type public."ThoughtAudienceType", output_audience_id uuid, match_team_id uuid) RETURNS TABLE(id uuid, content text, content_hash text, owner_id text, owner_type text, organization_id uuid, project_id uuid, team_id uuid, channel_id uuid, thread_id uuid, visibility text, sensitivity_tier text, importance double precision, metadata jsonb, created_at timestamp with time zone, embedding public.vector, search_vector tsvector, last_accessed_at timestamp with time zone, access_count integer)
    LANGUAGE sql STABLE
    AS $$
  SELECT c.*
  FROM scoped_thought_candidates(
    match_org_id,
    match_user_id,
    output_audience_type,
    output_audience_id
  ) AS c
  WHERE match_team_id IS NOT NULL
    AND (
      c.team_id = match_team_id
      OR (
        c.team_id IS NULL
        AND c.project_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM projects AS p
          WHERE p.id = c.project_id
            AND (
              p.team_id = match_team_id
              OR (
                p.team_id IS NULL
                AND EXISTS (SELECT 1 FROM teams AS tm WHERE tm.project_id = p.id AND tm.id = match_team_id)
              )
            )
        )
      )
    );
$$;

CREATE FUNCTION public.match_thoughts_hybrid(query_embedding public.vector, query_text text, match_org_id uuid, match_user_id uuid, output_audience_type public."ThoughtAudienceType", output_audience_id uuid, match_threshold double precision, match_limit integer, match_team_id uuid) RETURNS TABLE(id uuid, content text, content_hash text, owner_id text, owner_type text, organization_id uuid, project_id uuid, team_id uuid, channel_id uuid, thread_id uuid, visibility text, sensitivity_tier text, importance double precision, metadata jsonb, created_at timestamp with time zone, similarity double precision)
    LANGUAGE sql STABLE
    AS $$
  WITH accessible_thoughts AS (
    SELECT *
    FROM scoped_thought_candidates_in_team(
      match_org_id,
      match_user_id,
      output_audience_type,
      output_audience_id,
      match_team_id
    )
  ),
  search_query AS (
    SELECT websearch_to_tsquery('english', query_text) AS ts_query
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
      thought_outcome_score(t.id) AS outcome_score,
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
      thought_outcome_score(t.id) AS outcome_score,
      ts_rank_cd(t.search_vector, sq.ts_query, 32) AS lexical_similarity
    FROM accessible_thoughts AS t
    CROSS JOIN search_query AS sq
    WHERE numnode(sq.ts_query) > 0
      AND t.search_vector @@ sq.ts_query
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
      COALESCE(sr.outcome_score, lr.outcome_score, 0.33) AS outcome_score,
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
    rrf_score * (0.95 + 0.05 * recency_score) * (0.95 + 0.05 * outcome_score) AS similarity
  FROM fused
  ORDER BY similarity DESC, created_at DESC
  LIMIT match_limit;
$$;

CREATE FUNCTION public.match_thoughts_lexical(query_text text, match_org_id uuid, match_user_id uuid, output_audience_type public."ThoughtAudienceType", output_audience_id uuid, match_threshold double precision, match_limit integer, match_team_id uuid) RETURNS TABLE(id uuid, content text, content_hash text, owner_id text, owner_type text, organization_id uuid, project_id uuid, team_id uuid, channel_id uuid, thread_id uuid, visibility text, sensitivity_tier text, importance double precision, metadata jsonb, created_at timestamp with time zone, similarity double precision)
    LANGUAGE sql STABLE
    AS $$
  WITH search_query AS (
    SELECT websearch_to_tsquery('english', query_text) AS ts_query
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
      ts_rank_cd(t.search_vector, sq.ts_query, 32) AS lexical_similarity
    FROM scoped_thought_candidates_in_team(
      match_org_id,
      match_user_id,
      output_audience_type,
      output_audience_id,
      match_team_id
    ) AS t
    CROSS JOIN search_query AS sq
    WHERE numnode(sq.ts_query) > 0
      AND t.search_vector @@ sq.ts_query
      AND ts_rank_cd(t.search_vector, sq.ts_query, 32) > match_threshold
    ORDER BY lexical_similarity DESC, t.created_at DESC
    LIMIT GREATEST(match_limit * 5, 25)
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
    lexical_similarity + (thought_outcome_score(id) * 0.005) AS similarity
  FROM lexical_candidates
  ORDER BY similarity DESC, created_at DESC
  LIMIT match_limit;
$$;

CREATE FUNCTION public.match_thoughts_scoped(query_embedding public.vector, match_org_id uuid, match_user_id uuid, output_audience_type public."ThoughtAudienceType", output_audience_id uuid, match_threshold double precision, match_limit integer, match_team_id uuid) RETURNS TABLE(id uuid, content text, content_hash text, owner_id text, owner_type text, organization_id uuid, project_id uuid, team_id uuid, channel_id uuid, thread_id uuid, visibility text, sensitivity_tier text, importance double precision, metadata jsonb, created_at timestamp with time zone, similarity double precision)
    LANGUAGE sql STABLE
    AS $$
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
    (1 - (t.embedding <=> query_embedding))
      + (thought_outcome_score(t.id) * 0.005) AS similarity
  FROM scoped_thought_candidates_in_team(
    match_org_id,
    match_user_id,
    output_audience_type,
    output_audience_id,
    match_team_id
  ) AS t
  WHERE t.embedding IS NOT NULL
    AND 1 - (t.embedding <=> query_embedding) > match_threshold
  ORDER BY similarity DESC, t.created_at DESC
  LIMIT match_limit;
$$;

-- Which memories a run was shown, which it applied, and how it went
-- (docs/plans/2026-11-03-agent-learning/n2-experience-and-outcomes.md).
--
-- A recall ledger row now names the run it was written for. `applied_at` says
-- the run used the memory (read it whole, or cited it), and only an applied row
-- carries an outcome: exposure is not use. `outcome` comes from independent
-- evidence, never from the agent's own claim — a verifier, the person's next
-- turn as Jev judged it, a thumbs reaction, or a run that failed — and the
-- first source to decide wins; a later one overwrites only `unknown`.
-- `remember_revision_id` / `remember_bundle_hash` name the memory-service
-- revision an applied memory was read as, so the outcome can be reported to it.
ALTER TABLE "thought_recalls"
  ADD COLUMN "run_id" UUID,
  ADD COLUMN "applied_at" TIMESTAMPTZ(6),
  ADD COLUMN "outcome" TEXT,
  ADD COLUMN "outcome_source" TEXT,
  ADD COLUMN "outcome_at" TIMESTAMPTZ(6),
  ADD COLUMN "remember_revision_id" TEXT,
  ADD COLUMN "remember_bundle_hash" TEXT,
  ADD CONSTRAINT "thought_recalls_outcome_check"
    CHECK ("outcome" IS NULL OR "outcome" IN ('pass', 'fail', 'unknown')),
  ADD CONSTRAINT "thought_recalls_outcome_source_check"
    CHECK ("outcome_source" IS NULL OR "outcome_source" IN ('verifier', 'next_turn', 'reaction', 'terminal')),
  ADD CONSTRAINT "thought_recalls_outcome_applied_check"
    CHECK ("outcome" IS NULL OR "applied_at" IS NOT NULL);

CREATE INDEX "thought_recalls_run_id_thought_id_idx"
  ON "thought_recalls" ("run_id", "thought_id");

-- A run applies a memory at most once, however many rows recalled it.
CREATE UNIQUE INDEX "thought_recalls_run_applied_once_idx"
  ON "thought_recalls" ("run_id", "thought_id")
  WHERE "applied_at" IS NOT NULL;

-- The counters ranking reads, written in the same statement as the ledger row
-- that justifies them.
ALTER TABLE "thoughts"
  ADD COLUMN "applied_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "passed_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "failed_count" INTEGER NOT NULL DEFAULT 0;

-- Recall ranking reads that evidence instead of the dead reasoning-outcome
-- term (`thought_outcome_score`, which nothing in the run pipeline wrote). The
-- use prior is remember.ninja's (`learning-search.ts`): at most ±5 % of the
-- fused score, rising with applications and passes and falling with failures,
-- so a popular memory is not lifted for being retrieved. Recency is kept.
-- `packages/retrieval/src/fusion.ts` mirrors the formula.
CREATE OR REPLACE FUNCTION match_thoughts_in_scopes(
  query_embedding vector(1536),
  query_text text,
  match_org_id uuid,
  audience_types text[],
  audience_ids uuid[],
  current_audience_type "ThoughtAudienceType",
  current_audience_id uuid,
  running_agent_id uuid,
  match_threshold float DEFAULT 0.3,
  match_limit int DEFAULT 10
)
RETURNS TABLE (
  id uuid,
  content text,
  content_hash text,
  owner_id text,
  owner_type text,
  organization_id uuid,
  project_id uuid,
  team_id uuid,
  channel_id uuid,
  thread_id uuid,
  visibility text,
  sensitivity_tier text,
  importance float8,
  metadata jsonb,
  created_at timestamptz,
  similarity float8
)
LANGUAGE sql
STABLE
AS $$
  WITH scope_set AS (
    SELECT
      s.atype::"ThoughtAudienceType" AS audience_type,
      s.aid AS audience_id
    FROM unnest(audience_types, audience_ids) AS s(atype, aid)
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
      AND resolved.audience_type IS NOT NULL
      AND resolved.audience_id IS NOT NULL
      AND thought_audience_compatible_with_output(
        resolved.audience_type,
        resolved.audience_id,
        current_audience_type,
        current_audience_id,
        t.organization_id
      )
      AND (
        t.private_to_agent_id IS NULL
        OR t.private_to_agent_id = running_agent_id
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
    (rrf_score + (recency_score * 0.01)) * use_prior AS similarity
  FROM fused
  ORDER BY similarity DESC, created_at DESC
  LIMIT match_limit;
$$;

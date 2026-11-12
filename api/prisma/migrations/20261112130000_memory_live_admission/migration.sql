-- Memory search consumes the request's live, selected-team scope decision.
-- No organisation/team roster is stored or reconstructed in PostgreSQL.
CREATE FUNCTION memory_thought_is_active(t thoughts) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT t.deleted_at IS NULL
    AND COALESCE(t.metadata->>'suppressed', '') <> 'true'
    AND COALESCE(t.metadata->>'suppressionState', '') <> 'suppressed'
    AND t.metadata->>'remember_pending_failure' IS NULL
    AND COALESCE(t.metadata->'learning'->>'state', '') NOT IN
      ('suspended', 'stale', 'rejected', 'superseded', 'tombstoned');
$$;

CREATE FUNCTION memory_source_present(t thoughts) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT CASE t.audience_type::text
    WHEN 'channel' THEN EXISTS (
      SELECT 1 FROM channels c LEFT JOIN projects p ON p.id = c.project_id
      WHERE c.id = t.audience_id AND c.organization_id = t.organization_id
        AND c.deleted_at IS NULL AND (c.project_id IS NULL OR p.deleted_at IS NULL))
    WHEN 'project' THEN EXISTS (SELECT 1 FROM projects p
      WHERE p.id = t.audience_id AND p.organization_id = t.organization_id AND p.deleted_at IS NULL)
    WHEN 'team' THEN EXISTS (SELECT 1 FROM teams tm JOIN projects p ON p.id = tm.project_id
      WHERE tm.id = t.audience_id AND p.organization_id = t.organization_id AND p.deleted_at IS NULL)
    WHEN 'organization' THEN t.audience_id = t.organization_id
    WHEN 'user' THEN t.audience_id IS NOT NULL
    ELSE false END;
$$;

CREATE FUNCTION admitted_thought_candidates(
  match_org_id uuid, selected_team_id uuid, audience_types text[], audience_ids uuid[], running_agent_id uuid
) RETURNS SETOF thoughts LANGUAGE sql STABLE AS $$
  WITH scopes AS (
    SELECT s.atype, s.aid FROM unnest(audience_types, audience_ids) s(atype, aid)
    WHERE s.atype IS NOT NULL AND s.aid IS NOT NULL
      AND (s.atype <> 'channel' OR EXISTS (
        SELECT 1 FROM channels c LEFT JOIN projects p ON p.id = c.project_id
        WHERE c.id = s.aid AND c.organization_id = match_org_id AND c.deleted_at IS NULL
          AND (c.project_id IS NULL OR p.deleted_at IS NULL)))
      AND (s.atype <> 'project' OR EXISTS (
        SELECT 1 FROM projects p WHERE p.id = s.aid AND p.organization_id = match_org_id AND p.deleted_at IS NULL))
  )
  SELECT t.* FROM thoughts t LEFT JOIN projects p ON p.id = t.project_id
  CROSS JOIN LATERAL (
    SELECT COALESCE(t.user_id,
      (SELECT CASE WHEN count(*) > 0 AND count(source_author_user_id) = count(*)
          AND count(DISTINCT source_author_user_id) = 1 THEN min(source_author_user_id::text)::uuid END
        FROM thought_disclosure_sources WHERE thought_id = t.id),
      CASE WHEN t.owner_type = 'user' AND t.owner_id ~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND NOT EXISTS (SELECT 1 FROM thought_disclosure_sources WHERE thought_id = t.id)
        THEN t.owner_id::uuid END) AS owner_id,
      memory_source_present(t) AS present
  ) source
  WHERE t.organization_id = match_org_id AND selected_team_id IS NOT NULL
    AND (t.team_id = selected_team_id OR (t.team_id IS NULL AND
      (p.team_id = selected_team_id OR (p.team_id IS NULL AND EXISTS (
        SELECT 1 FROM teams tm WHERE tm.id = selected_team_id AND tm.project_id = p.id)))))
    AND memory_thought_is_active(t)
    AND (t.private_to_agent_id IS NULL OR t.private_to_agent_id = running_agent_id)
    AND EXISTS (SELECT 1 FROM scopes s WHERE
      (source.present AND s.atype = t.audience_type::text AND s.aid = t.audience_id)
      OR (NOT source.present AND s.atype = 'user' AND s.aid = source.owner_id))
    AND NOT EXISTS (
      SELECT 1 FROM thought_disclosure_sources ds WHERE ds.thought_id = t.id
        AND NOT EXISTS (SELECT 1 FROM scopes s WHERE s.atype = 'channel' AND s.aid = ds.source_channel_id)
        -- Only the loader's existing, exact owner-orphan rule survives a deleted room.
        AND NOT (NOT source.present AND t.audience_type = 'channel' AND t.audience_id IS NOT NULL
          AND ds.source_channel_id = t.audience_id AND ds.source_author_user_id = source.owner_id
          AND NOT EXISTS (SELECT 1 FROM thought_disclosure_sources other WHERE other.thought_id = t.id
            AND (other.source_channel_id <> t.audience_id
              OR other.source_author_user_id IS DISTINCT FROM source.owner_id)))
    );
$$;

CREATE FUNCTION match_admitted_thoughts(
  query_embedding vector, query_model text, query_text text, search_mode text,
  match_org_id uuid, selected_team_id uuid, audience_types text[], audience_ids uuid[],
  running_agent_id uuid, match_threshold float DEFAULT 0.3, match_limit int DEFAULT 10
) RETURNS TABLE (
  id uuid, content text, content_hash text, memory_type text, owner_id text, owner_type text,
  organization_id uuid, project_id uuid, team_id uuid, channel_id uuid, thread_id uuid,
  visibility text, sensitivity_tier text, importance float8, metadata jsonb,
  created_at timestamptz, similarity float8, relevance_similarity float8
) LANGUAGE sql STABLE AS $$
  WITH accessible AS MATERIALIZED (
    SELECT t.* FROM admitted_thought_candidates(
      match_org_id, selected_team_id, audience_types, audience_ids, running_agent_id) t
  ), search_query AS (SELECT websearch_to_tsquery('english', query_text) AS q),
  semantic AS (
    SELECT t.id, 1 - (t.embedding <=> query_embedding) AS relevance,
      row_number() OVER (ORDER BY t.embedding <=> query_embedding, t.created_at DESC, t.id) AS rank
    FROM accessible t WHERE search_mode IN ('semantic', 'hybrid') AND query_embedding IS NOT NULL
      AND t.embedding IS NOT NULL AND query_model IS NOT NULL AND t.embedding_model = query_model
      AND 1 - (t.embedding <=> query_embedding) > match_threshold
    ORDER BY relevance DESC, t.created_at DESC, t.id LIMIT GREATEST(match_limit * 5, 25)
  ), lexical AS (
    SELECT t.id, ts_rank_cd(t.search_vector, sq.q, 32) AS relevance,
      row_number() OVER (ORDER BY ts_rank_cd(t.search_vector, sq.q, 32) DESC, t.created_at DESC, t.id) AS rank
    FROM accessible t CROSS JOIN search_query sq
    WHERE search_mode IN ('lexical', 'hybrid') AND numnode(sq.q) > 0 AND t.search_vector @@ sq.q
      AND (search_mode <> 'lexical' OR ts_rank_cd(t.search_vector, sq.q, 32) > match_threshold)
    ORDER BY relevance DESC, t.created_at DESC, t.id LIMIT GREATEST(match_limit * 5, 25)
  ), ranked AS (
    SELECT COALESCE(s.id, l.id) AS id, CASE search_mode
      WHEN 'semantic' THEN s.relevance WHEN 'lexical' THEN l.relevance
      ELSE COALESCE(1.0 / (60 + s.rank), 0) + COALESCE(1.0 / (60 + l.rank), 0) END AS score
    FROM semantic s FULL OUTER JOIN lexical l ON l.id = s.id
  )
  SELECT t.id, t.content, t.content_hash, t.memory_type::text, t.owner_id, t.owner_type::text,
    t.organization_id, t.project_id, t.team_id, t.channel_id, t.thread_id,
    t.visibility::text, t.sensitivity_tier::text, t.importance, t.metadata, t.created_at,
    (r.score * CASE WHEN search_mode = 'hybrid' THEN
      (0.95 + 0.05 / (1 + GREATEST(0, EXTRACT(EPOCH FROM
        (now() - COALESCE(t.last_accessed_at, t.created_at))) / 86400.0) * 0.01))
      * (1.0 + 0.05 * LEAST(1.0, ln(1.0 + t.applied_count + t.passed_count) / ln(11.0))
        - 0.05 * t.failed_count::float8 / (t.applied_count + t.passed_count + t.failed_count + 1))
      ELSE 1 END)::float8 AS similarity,
    CASE WHEN t.embedding_model = query_model AND query_embedding IS NOT NULL
      THEN 1 - (t.embedding <=> query_embedding) ELSE NULL END AS relevance_similarity
  FROM ranked r JOIN accessible t ON t.id = r.id
  ORDER BY similarity DESC, t.created_at DESC, t.id LIMIT GREATEST(match_limit, 0);
$$;

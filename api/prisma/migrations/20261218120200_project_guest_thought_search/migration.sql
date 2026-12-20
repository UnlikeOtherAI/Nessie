CREATE OR REPLACE FUNCTION public.scoped_thought_candidates_in_team(
  match_org_id uuid, match_user_id uuid, output_audience_type public."ThoughtAudienceType",
  output_audience_id uuid, match_team_id uuid
) RETURNS TABLE(
  id uuid, content text, content_hash text, owner_id text, owner_type text, organization_id uuid,
  project_id uuid, team_id uuid, channel_id uuid, thread_id uuid, visibility text, sensitivity_tier text,
  importance double precision, metadata jsonb, created_at timestamp with time zone, embedding public.vector,
  search_vector tsvector, last_accessed_at timestamp with time zone, access_count integer
)
LANGUAGE sql STABLE AS $$
  SELECT c.*
  FROM scoped_thought_candidates(match_org_id, match_user_id, output_audience_type, output_audience_id) AS c
  WHERE match_team_id IS NOT NULL
    AND (c.team_id = match_team_id OR (c.team_id IS NULL AND EXISTS (
      SELECT 1 FROM projects p WHERE p.id = c.project_id
        AND (p.team_id = match_team_id OR (p.team_id IS NULL AND EXISTS (
          SELECT 1 FROM teams tm WHERE tm.project_id = p.id AND tm.id = match_team_id
        )))
    )))
    AND (NOT EXISTS (
      SELECT 1 FROM guest_setups gs WHERE gs.team_id = match_team_id AND gs.user_id = match_user_id
    ) OR EXISTS (
      SELECT 1 FROM thoughts t
      CROSS JOIN LATERAL (
        SELECT resolve_thought_audience_type(t.audience_type, t.visibility, t.owner_type, t.owner_id,
          t.user_id, t.organization_id, t.project_id, t.team_id, t.channel_id) AS kind
      ) a
      CROSS JOIN LATERAL (
        SELECT resolve_thought_audience_id(t.audience_id, a.kind, t.organization_id, t.project_id,
          t.team_id, t.channel_id, t.user_id, t.owner_type, t.owner_id) AS id
      ) audience
      WHERE t.id = c.id AND (
        (a.kind = 'user' AND audience.id = match_user_id)
        OR (a.kind = 'project' AND EXISTS (
          SELECT 1 FROM project_members pm JOIN projects p ON p.id = pm.project_id
          WHERE pm.user_id = match_user_id AND p.id = audience.id
            AND p.organization_id = match_org_id AND p.deleted_at IS NULL
            AND (p.team_id = match_team_id OR (p.team_id IS NULL AND EXISTS (
              SELECT 1 FROM teams tm WHERE tm.project_id = p.id AND tm.id = match_team_id
            )))
        ))
        OR (a.kind = 'channel' AND EXISTS (
          SELECT 1 FROM channels ch JOIN projects p ON p.id = ch.project_id
          WHERE ch.id = audience.id AND ch.organization_id = match_org_id AND ch.deleted_at IS NULL
            AND ch.system_channel_type IS DISTINCT FROM 'agent_email'
            AND p.deleted_at IS NULL AND (p.team_id = match_team_id OR (p.team_id IS NULL AND EXISTS (
              SELECT 1 FROM teams tm WHERE tm.project_id = p.id AND tm.id = match_team_id
            )))
            AND ((ch.type = 'dm' AND EXISTS (
              SELECT 1 FROM channel_members cm WHERE cm.channel_id = ch.id AND cm.user_id = match_user_id
            )) OR (ch.type <> 'dm' AND EXISTS (
              SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = match_user_id
            )))
        ))
      )
    ));
$$;

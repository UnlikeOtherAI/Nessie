-- Board moves, shared edits and inbound sync may already hold the ticket
-- project. A verifier must never take its sandbox first, even for a lower UUID.
CREATE OR REPLACE FUNCTION public.lock_ticket_delivery_projects(project_key uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  owner_org uuid;
  owner_team uuid;
  target_project text;
  peer uuid;
  nested_target text;
BEGIN
  SELECT organization_id, team_id, live_verification_target #>> '{sandbox,projectId}'
    INTO owner_org, owner_team, target_project FROM projects WHERE id = project_key FOR UPDATE;
  IF target_project = project_key::text THEN
    peer := project_key;
  ELSIF target_project IS NOT NULL THEN
    IF owner_team IS NULL THEN
      SELECT id INTO owner_team FROM teams WHERE project_id = project_key
        AND NOT system_managed ORDER BY created_at, id LIMIT 1;
    END IF;
    SELECT p.id, p.live_verification_target #>> '{sandbox,projectId}'
      INTO peer, nested_target FROM projects p
      WHERE p.id::text = target_project AND p.organization_id = owner_org
        AND (p.team_id = owner_team OR (p.team_id IS NULL AND EXISTS (
          SELECT 1 FROM teams WHERE id = owner_team AND project_id = p.id AND NOT system_managed)));
    IF peer IS NOT NULL THEN
      -- A sandbox that also targets another project can form a cycle.
      -- Do not wait on a busy descending edge of such a chain. A missing
      -- lock withholds completion and leaves the challenge retryable.
      IF peer < project_key AND nested_target IS NOT NULL AND nested_target <> peer::text THEN
        PERFORM id FROM projects WHERE id = peer FOR UPDATE SKIP LOCKED;
      ELSE
        PERFORM id FROM projects WHERE id = peer FOR UPDATE;
      END IF;
      IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
  END IF;
  RETURN peer;
END;
$$;

-- Ticket and scratch writes take FOR UPDATE in the archive triggers. Two
-- writers cannot safely take SHARE first and then both upgrade. Discover
-- the same-team sandbox, lock the pair in UUID order even for reciprocal
-- sandboxes, and let the caller revalidate the target under those locks.
CREATE FUNCTION public.lock_ticket_delivery_projects(project_key uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  owner_org uuid;
  owner_team uuid;
  target_project text;
  peer uuid;
BEGIN
  SELECT organization_id, team_id, live_verification_target #>> '{sandbox,projectId}'
    INTO owner_org, owner_team, target_project FROM projects WHERE id = project_key;
  IF target_project = project_key::text THEN
    peer := project_key;
  ELSIF target_project IS NOT NULL THEN
    IF owner_team IS NULL THEN
      SELECT id INTO owner_team FROM teams WHERE project_id = project_key
        AND NOT system_managed ORDER BY created_at, id LIMIT 1;
    END IF;
    SELECT p.id INTO peer FROM projects p
      WHERE p.id::text = target_project AND p.organization_id = owner_org
        AND (p.team_id = owner_team OR (p.team_id IS NULL AND EXISTS (
          SELECT 1 FROM teams WHERE id = owner_team AND project_id = p.id AND NOT system_managed)));
  END IF;
  PERFORM id FROM projects WHERE id IN (project_key, peer) ORDER BY id FOR UPDATE;
  RETURN peer;
END;
$$;

CREATE OR REPLACE FUNCTION public.require_verified_task_delivery(
  task_key uuid, project_key uuid, task_required boolean, plan_revision integer, proof jsonb
) RETURNS void LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  locked_sandbox uuid;
  policy projects%ROWTYPE;
  sandbox jsonb;
  selected_team uuid;
  usable_target boolean;
  delivery agent_ticket_work%ROWTYPE;
  attestation jsonb;
  current_merge text;
BEGIN
  locked_sandbox := public.lock_ticket_delivery_projects(project_key);
  SELECT * INTO policy FROM projects WHERE id = project_key FOR UPDATE;
  IF NOT (task_required OR coalesce(policy.live_verification_required, false)) THEN
    RETURN;
  END IF;
  SELECT * INTO delivery FROM agent_ticket_work WHERE task_id = task_key AND project_id = project_key
    ORDER BY started_at DESC, id DESC LIMIT 1;
  SELECT live_verification_authority->'merge' INTO attestation FROM tasks WHERE id = task_key;
  IF delivery.last_pr_state = 'MERGED' AND (delivery.status = 'active'
    OR (delivery.status = 'done' AND delivery.ended_reason = 'merged')) THEN
    current_merge := coalesce(delivery.delivery_receipt->'forgejoLiveMerge'->>'sha', delivery.delivery_receipt->'merge'->>'mergeCommit');
  END IF;
  sandbox := policy.live_verification_target->'sandbox';
  usable_target := policy.live_verification_target IS NOT NULL
    AND policy.archived_at IS NULL AND policy.deleted_at IS NULL;
  IF usable_target AND sandbox IS NOT NULL THEN
    -- A target changed while we waited must not lead to a new, unordered lock.
    IF locked_sandbox IS NULL OR sandbox->>'projectId' IS DISTINCT FROM locked_sandbox::text THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'LIVE_VERIFICATION_REQUIRED';
    END IF;
    SELECT coalesce(policy.team_id, (SELECT id FROM teams WHERE project_id = policy.id
      AND NOT system_managed ORDER BY created_at, id LIMIT 1)) INTO selected_team;
    PERFORM b.id FROM projects p JOIN boards b ON b.project_id = p.id
    WHERE b.id::text = sandbox->>'boardId' AND p.id::text = sandbox->>'projectId'
      AND b.archived_at IS NULL AND b.managed_source_id IS NULL
      AND p.archived_at IS NULL AND p.deleted_at IS NULL AND p.organization_id = policy.organization_id
      AND (p.team_id = selected_team OR (p.team_id IS NULL AND EXISTS (
        SELECT 1 FROM teams WHERE id = selected_team AND project_id = p.id AND NOT system_managed)))
    FOR SHARE OF p, b;
    usable_target := FOUND;
  END IF;
  IF NOT coalesce(usable_target
       AND proof->>'state' = 'verified'
       AND proof->>'projectId' = project_key::text
       AND (proof->>'workId') IS NOT DISTINCT FROM delivery.id::text
       AND CASE WHEN proof ? 'mergeAttestationId' THEN current_merge IS NULL
         AND NOT public.has_connected_live_delivery(task_key, project_key)
         AND proof->>'mergeAttestationId' = attestation->>'id'
         AND proof->>'mergedSha' = attestation->>'mergedSha' AND proof->>'deployedSha' = attestation->>'mergedSha'
         ELSE proof->>'mergedSha' = current_merge END
       AND proof->'evalRevision' = to_jsonb(plan_revision)
       AND proof->'targetRevision' = to_jsonb(policy.live_verification_target_revision), false)
  THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'LIVE_VERIFICATION_REQUIRED';
  END IF;
END;
$$;

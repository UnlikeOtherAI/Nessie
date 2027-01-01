-- The sandbox can belong to another project. Take its project lock before
-- its board lock, in the same order as a rename or a change of access.
CREATE OR REPLACE FUNCTION public.require_verified_task_delivery(
  task_key uuid, project_key uuid, task_required boolean, plan_revision integer, proof jsonb
) RETURNS void LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  policy projects%ROWTYPE;
  sandbox jsonb;
  selected_team uuid;
  usable_target boolean;
  delivery agent_ticket_work%ROWTYPE;
  attestation jsonb;
  current_merge text;
BEGIN
  SELECT * INTO policy FROM projects WHERE id = project_key FOR SHARE;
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

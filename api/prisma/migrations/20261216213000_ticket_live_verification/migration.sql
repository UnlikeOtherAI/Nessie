ALTER TABLE projects
  ADD COLUMN live_verification_required boolean NOT NULL DEFAULT false,
  ADD COLUMN live_verification_target jsonb,
  ADD COLUMN live_verification_target_revision integer NOT NULL DEFAULT 0;

ALTER TABLE tasks
  ADD COLUMN live_verification_required boolean NOT NULL DEFAULT false,
  ADD COLUMN live_verification_revision integer NOT NULL DEFAULT 0,
  ADD COLUMN live_verification jsonb,
  ADD COLUMN live_verification_authority jsonb;

CREATE FUNCTION public.invalidate_task_live_verification_authority() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.live_verification_revision := OLD.live_verification_revision + 1;
  RETURN NEW;
END;
$$;

CREATE TRIGGER invalidate_task_live_verification_authority
BEFORE UPDATE OF live_verification_authority ON tasks FOR EACH ROW
WHEN (OLD.live_verification_authority IS DISTINCT FROM NEW.live_verification_authority)
EXECUTE FUNCTION public.invalidate_task_live_verification_authority();

ALTER TABLE task_evals ADD COLUMN live_verification jsonb;

-- A declared live Eval opts the ticket in permanently. An edit to any live
-- criterion invalidates the prior verdict. Ticking an ordinary box does neither.
CREATE FUNCTION public.advance_task_live_verification_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.live_verification IS NULL
     OR TG_OP = 'DELETE' AND OLD.live_verification IS NULL
     OR TG_OP = 'UPDATE' AND ROW(OLD.live_verification, OLD.title, OLD.description, OLD.links)
          IS NOT DISTINCT FROM ROW(NEW.live_verification, NEW.title, NEW.description, NEW.links)
     OR TG_OP = 'UPDATE' AND OLD.live_verification IS NULL AND NEW.live_verification IS NULL
  THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM tasks WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.task_id ELSE NEW.task_id END
    AND status = 'done') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'REOPEN_TICKET_BEFORE_EDITING_LIVE_EVAL';
  END IF;
  UPDATE tasks SET live_verification_required = true, live_verification_revision = live_verification_revision + 1
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.task_id ELSE NEW.task_id END;
  RETURN NULL;
END;
$$;

CREATE TRIGGER advance_task_live_verification_revision
AFTER INSERT OR UPDATE OR DELETE ON task_evals
FOR EACH ROW EXECUTE FUNCTION public.advance_task_live_verification_revision();

-- This backstop also covers mirrored imports, legacy replicas and workflow
-- writers that never call the project-task service. Use the project's row lock
-- to order config changes against completion.
CREATE FUNCTION public.has_connected_live_delivery(task_key uuid, project_key uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
  SELECT EXISTS (SELECT 1 FROM agent_ticket_work WHERE task_id = task_key AND project_id = project_key
    AND pull_request_url IS NOT NULL)
  OR EXISTS (SELECT 1 FROM dev_ticket_writers WHERE task_id = task_key AND project_id = project_key
    AND (pr_number IS NOT NULL OR pr_attempt_at IS NOT NULL
      OR intent #>> '{repository,provider}' IN ('github', 'forgejo')));
$$;

CREATE FUNCTION public.require_verified_task_delivery(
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
    PERFORM b.id FROM boards b JOIN projects p ON p.id = b.project_id
    WHERE b.id::text = sandbox->>'boardId' AND p.id::text = sandbox->>'projectId'
      AND b.archived_at IS NULL AND b.managed_source_id IS NULL
      AND p.archived_at IS NULL AND p.deleted_at IS NULL AND p.organization_id = policy.organization_id
      AND (p.team_id = selected_team OR (p.team_id IS NULL AND EXISTS (
        SELECT 1 FROM teams WHERE id = selected_team AND project_id = p.id AND NOT system_managed)))
    FOR SHARE OF b, p;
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

CREATE FUNCTION public.guard_task_live_completion() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Once opted in, a ticket cannot be rehomed to shed the obligation.
    IF OLD.project_id IS DISTINCT FROM NEW.project_id THEN
      NEW.live_verification_required := NEW.live_verification_required OR OLD.live_verification_required
        OR coalesce((SELECT live_verification_required FROM projects WHERE id = OLD.project_id FOR SHARE), false);
    END IF;
    IF OLD.status = 'done' AND NEW.status = 'done' AND OLD.project_id IS NOT DISTINCT FROM NEW.project_id THEN
      RETURN NEW;
    END IF;
    IF OLD.status = 'done' AND NEW.status <> 'done' OR OLD.status = 'review' AND NEW.status NOT IN ('review', 'done')
      AND (NEW.live_verification IS NOT DISTINCT FROM OLD.live_verification OR NEW.live_verification->>'state' <> 'failed') THEN
      NEW.live_verification_revision := NEW.live_verification_revision + 1;
    END IF;
  END IF;
  IF NEW.status = 'done' THEN
    PERFORM public.require_verified_task_delivery(NEW.id, NEW.project_id, NEW.live_verification_required,
      NEW.live_verification_revision, NEW.live_verification);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_task_live_completion
BEFORE INSERT OR UPDATE OF status, project_id ON tasks
FOR EACH ROW EXECUTE FUNCTION public.guard_task_live_completion();

CREATE FUNCTION public.guard_live_task_placement() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  ticket tasks%ROWTYPE;
BEGIN
  IF EXISTS (SELECT 1 FROM board_columns WHERE id = NEW.column_id AND category = 'done') THEN
    SELECT * INTO ticket FROM tasks WHERE id = NEW.task_id FOR NO KEY UPDATE;
    IF ticket.status <> 'done' THEN
      PERFORM public.require_verified_task_delivery(ticket.id, ticket.project_id, ticket.live_verification_required,
        ticket.live_verification_revision, ticket.live_verification);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_live_task_placement
BEFORE INSERT OR UPDATE OF column_id ON task_board_placements
FOR EACH ROW EXECUTE FUNCTION public.guard_live_task_placement();


CREATE TABLE live_verification_challenges (
  key_hash text PRIMARY KEY,
  task_id uuid NOT NULL,
  eval_id uuid NOT NULL,
  team_id uuid NOT NULL,
  project_id uuid NOT NULL,
  target_revision integer NOT NULL,
  eval_revision integer NOT NULL,
  deployed_sha text NOT NULL,
  scratch_id uuid NOT NULL,
  expires_at timestamp(3) NOT NULL,
  finished_at timestamp(3)
);
CREATE INDEX live_verification_challenges_expires_at_idx ON live_verification_challenges (expires_at);


CREATE FUNCTION public.guard_ticket_work_live_completion() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  ticket tasks%ROWTYPE;
BEGIN
  SELECT * INTO ticket FROM tasks WHERE id = NEW.task_id FOR NO KEY UPDATE;
  PERFORM public.require_verified_task_delivery(ticket.id, ticket.project_id, ticket.live_verification_required,
    ticket.live_verification_revision, ticket.live_verification);
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_ticket_work_live_completion
BEFORE UPDATE OF status, ended_reason ON agent_ticket_work FOR EACH ROW
WHEN (NEW.status = 'done' AND NEW.ended_reason = 'merged' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.guard_ticket_work_live_completion();

CREATE FUNCTION public.invalidate_live_verification_delivery() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(OLD.pull_request_url, OLD.last_pr_state, OLD.delivery_receipt->'merge'->>'mergeCommit',
    OLD.delivery_receipt->'forgejoLiveMerge'->>'sha') IS NOT DISTINCT FROM
    ROW(NEW.pull_request_url, NEW.last_pr_state, NEW.delivery_receipt->'merge'->>'mergeCommit', NEW.delivery_receipt->'forgejoLiveMerge'->>'sha')
  THEN RETURN NULL;
  END IF;
  UPDATE tasks SET live_verification_revision = live_verification_revision + 1
    WHERE id = NEW.task_id AND (live_verification_required OR live_verification IS NOT NULL
      OR EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND live_verification_required));
  RETURN NULL;
END;
$$;

CREATE TRIGGER invalidate_live_verification_delivery
AFTER INSERT OR UPDATE OF pull_request_url, last_pr_state, delivery_receipt ON agent_ticket_work
FOR EACH ROW EXECUTE FUNCTION public.invalidate_live_verification_delivery();

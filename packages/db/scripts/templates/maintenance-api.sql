CREATE FUNCTION security.dispatch_reduce_approval_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $approval$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_approval_expiry','api_approval_expiry'); original record; changed boolean:=false;
BEGIN
 SELECT id,status,action,run_id,agent_id,expires_at INTO original FROM public.approval_requests
  WHERE id=receipt.target_key::uuid AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' FOR UPDATE;
 IF original.status='pending' AND original.expires_at<=statement_timestamp() THEN
  UPDATE public.approval_requests SET status='expired',updated_at=statement_timestamp() WHERE id=original.id;
  changed:=FOUND;
 ELSIF original.status IS DISTINCT FROM 'expired' THEN
  PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb;
 END IF;
 IF original.action IN ('tool.invoke','deepcrm.tool.continue') THEN
  UPDATE public.runs SET status='failed',finished_at=statement_timestamp()
   WHERE id=original.run_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
    AND isolation_state='active' AND status='waiting_approval';
  IF FOUND THEN
   changed:=true;
   UPDATE public.tasks SET status='failed',updated_at=statement_timestamp()
    WHERE run_id=original.run_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
     AND isolation_state='active' AND NOT EXISTS(SELECT 1 FROM public.boards b
      WHERE b.id=tasks.board_id AND b.archived_at IS NOT NULL);
  END IF;
 END IF;
 UPDATE public.agents SET status='idle',updated_at=statement_timestamp()
  WHERE id=original.agent_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' AND status='waiting_approval'
   AND NOT EXISTS(SELECT 1 FROM public.runs r WHERE r.agent_id=original.agent_id
    AND r.organization_id=receipt.organization_id AND r.team_id=receipt.team_id
    AND r.isolation_state='active' AND r.status='waiting_approval');
 changed:=changed OR FOUND;
 PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $approval$;

CREATE FUNCTION security.dispatch_reduce_agent_card_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $card$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_agent_card_expiry','api_agent_card_expiry'); original record; personal_grant record; changed boolean:=false;
BEGIN
 SELECT id,status,expires_at,wait_run_id,run_id,agent_id,thread_id,temporary_login_grant_id,
  maintenance_metadata_captured INTO original FROM public.agent_cards
  WHERE id=receipt.target_key::uuid AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' FOR UPDATE;
 IF NOT original.maintenance_metadata_captured OR (receipt.source_variant='primary'
  AND original.temporary_login_grant_id IS NOT NULL) OR (receipt.source_variant='temporary_login'
  AND original.temporary_login_grant_id IS NULL) THEN
  RAISE EXCEPTION 'Original captured card source refused' USING ERRCODE='42501'; END IF;
 IF original.status='open' AND original.expires_at<=statement_timestamp() THEN
  UPDATE public.agent_cards SET status='expired',updated_at=statement_timestamp() WHERE id=original.id;
  changed:=FOUND;
 ELSIF original.status IS DISTINCT FROM 'expired' THEN
  PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb;
 END IF;
 IF receipt.source_variant='temporary_login' AND original.wait_run_id=original.run_id THEN
  SELECT id,session_id INTO personal_grant FROM public.browser_personal_access_grants
   WHERE id=original.temporary_login_grant_id AND run_id=original.run_id AND agent_id=original.agent_id
    AND thread_id=original.thread_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
    AND isolation_state='active';
  UPDATE public.browser_personal_access_grants SET status='expired',revoked_at=statement_timestamp(),
   updated_at=statement_timestamp() WHERE id=personal_grant.id AND status IN ('pending','active');
  changed:=changed OR FOUND;
  UPDATE public.runs SET status='cancelled',finished_at=statement_timestamp()
   WHERE id=original.wait_run_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
    AND isolation_state='active' AND status='waiting_input';
  changed:=changed OR FOUND;
  -- Remote teardown remains an independently proved provider effect. Never declare it released here.
  UPDATE public.cloud_browser_sessions SET status='releasing',connect_capability_ciphertext=NULL,origin_gate=NULL,
   released_by='expired_browser_login_card',updated_at=statement_timestamp()
   WHERE id=personal_grant.session_id AND run_id=original.run_id AND organization_id=receipt.organization_id
    AND team_id=receipt.team_id AND isolation_state='active' AND status IN ('active','allocating');
  changed:=changed OR FOUND;
 END IF;
 PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $card$;

CREATE FUNCTION security.dispatch_reduce_push_presence_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $presence$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_push_presence_expiry','api_push_presence_expiry'); changed boolean;
BEGIN
 DELETE FROM public.user_push_surface_presence WHERE id=receipt.target_key::uuid
  AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
  AND last_seen_at<statement_timestamp()-interval '90 seconds';
 changed:=FOUND; PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $presence$;

CREATE FUNCTION security.dispatch_reduce_local_inference_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inference$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_local_inference_expiry','api_local_inference_expiry'); changed boolean;
BEGIN
 IF receipt.source_variant='primary' THEN
  UPDATE public.local_inference_attempts SET state='expired',failure_reason='deadline_exceeded',
   terminal_at=statement_timestamp(),updated_at=statement_timestamp() WHERE id=receipt.target_key::uuid
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
   AND state IN ('queued','leased','accepted') AND deadline_at<=statement_timestamp();
  changed:=FOUND;
 ELSIF receipt.source_variant='terminal_attempt' THEN
  DELETE FROM public.local_inference_frames WHERE attempt_id=receipt.target_key::uuid
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  DELETE FROM public.local_inference_attempts WHERE id=receipt.target_key::uuid
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
   AND state IN ('completed','failed','cancelled','expired') AND terminal_at<=statement_timestamp()-interval '1 hour';
  changed:=FOUND;
 ELSIF receipt.source_variant='acknowledged_frame' THEN
  DELETE FROM public.local_inference_frames WHERE id=receipt.target_key::uuid
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
   AND acknowledged_at<=statement_timestamp()-interval '1 hour';
  changed:=FOUND;
 ELSE RAISE EXCEPTION 'Closed inference maintenance variant required' USING ERRCODE='42501'; END IF;
 PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $inference$;

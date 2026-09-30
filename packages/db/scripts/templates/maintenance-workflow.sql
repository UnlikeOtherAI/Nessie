CREATE FUNCTION security.dispatch_reduce_workflow_step_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $workflow$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_workflow_step_expiry','workflow_step_reap'); run_id uuid; changed boolean; fixed_summary text;
BEGIN
 SELECT workflow_run_id,CASE WHEN lease_expires_at<=statement_timestamp() THEN
  'Workflow step reclaimed: worker lease expired (the worker working this step crashed or stopped heartbeating).'
  ELSE 'Workflow step reclaimed: deadline expired while waiting on an external continuation.' END
  INTO run_id,fixed_summary FROM public.workflow_step_runs WHERE id=receipt.target_key::uuid
  AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
  AND status='running' AND (lease_expires_at<=statement_timestamp() OR deadline_at<=statement_timestamp());
 PERFORM 1 FROM public.workflow_runs WHERE id=run_id AND organization_id=receipt.organization_id
  AND team_id=receipt.team_id AND isolation_state='active' AND status IN ('pending','running') FOR UPDATE;
 IF NOT FOUND THEN PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 UPDATE public.workflow_step_runs SET status='failed',error_message=fixed_summary,
  finished_at=statement_timestamp(),lease_owner_id=NULL,lease_expires_at=NULL,deadline_at=NULL,updated_at=statement_timestamp()
  WHERE id=receipt.target_key::uuid AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' AND status='running'
   AND (lease_expires_at<=statement_timestamp() OR deadline_at<=statement_timestamp());
 changed:=FOUND;
 IF changed THEN
  UPDATE public.workflow_step_runs SET status='skipped',finished_at=statement_timestamp(),updated_at=statement_timestamp()
   WHERE workflow_run_id=run_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
    AND isolation_state='active' AND status IN ('pending','blocked');
  UPDATE public.workflow_runs SET status='failed',summary=fixed_summary,
   finished_at=statement_timestamp(),updated_at=statement_timestamp()
   WHERE id=run_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
    AND isolation_state='active' AND status IN ('pending','running');
 END IF;
 PERFORM security.dispatch_maintenance_finish();
 IF NOT changed THEN RETURN '{"changed":false}'::jsonb; END IF;
 RETURN jsonb_build_object('changed',true,'workflowRunId',run_id,'stepRunId',receipt.target_key::uuid,'runFailed',true);
END $workflow$;

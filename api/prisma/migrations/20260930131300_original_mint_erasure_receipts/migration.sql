CREATE FUNCTION security.retire_subscription_mint_for_original_erasure() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $retire$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt();
 tombstone record; o security.subscription_credential_origins;
BEGIN
 IF receipt.id IS NULL OR receipt.kind<>'model_subscription_vault_erasure'
  OR security.current_control()->>'operation'<>'dispatch_read_vault_tombstone_erasure' THEN RETURN false; END IF;
 SELECT t.id,t.subscription_id,t.credential_id,t.vault_secret_name,t.mint_reservation_id,t.user_id INTO tombstone
  FROM public.model_subscription_vault_tombstones t WHERE t.id=receipt.target_key::uuid
   AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id AND t.isolation_state='active'
   AND t.retirement_captured AND t.deleted_at IS NULL;
 IF tombstone.id IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('nessie:model-subscription:'||tombstone.subscription_id::text));
 IF (security.dispatch_maintenance_receipt()).id IS NULL THEN
  RAISE EXCEPTION 'Original erasure lifetime expired' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM security.subscription_credential_origins WHERE credential_id=tombstone.credential_id FOR UPDATE;
 IF o.credential_id IS NULL OR o.subscription_id IS DISTINCT FROM tombstone.subscription_id
  OR o.organization_id IS DISTINCT FROM receipt.organization_id OR o.team_id IS DISTINCT FROM receipt.team_id
  OR o.user_id IS DISTINCT FROM tombstone.user_id OR o.vault_secret_name IS DISTINCT FROM tombstone.vault_secret_name
  OR EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
   AND (c.id=o.credential_id OR c.vault_secret_name=o.vault_secret_name)) THEN RETURN false; END IF;
 IF tombstone.mint_reservation_id IS NOT NULL THEN
  IF o.reservation_id IS DISTINCT FROM tombstone.mint_reservation_id OR o.mint_tombstone_id IS DISTINCT FROM tombstone.id THEN
   RETURN false; END IF;
  IF o.reservation_state='reserved' AND o.reservation_expires_at<=clock_timestamp() THEN
   UPDATE security.subscription_credential_origins SET reservation_state='retired',retired_at=clock_timestamp()
    WHERE credential_id=o.credential_id AND reservation_state='reserved';
  ELSIF o.reservation_state<>'retired' THEN RETURN false; END IF;
 ELSIF o.reservation_state<>'retired' THEN RETURN false;
 END IF;
 IF (security.dispatch_maintenance_receipt()).id IS NULL THEN
  RAISE EXCEPTION 'Original erasure lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN true;
END $retire$;

ALTER FUNCTION security.retire_subscription_mint_for_original_erasure() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.retire_subscription_mint_for_original_erasure() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.retire_subscription_mint_for_original_erasure() TO nessie_dispatch_broker_owner;
GRANT EXECUTE ON FUNCTION security.dispatch_maintenance_receipt() TO nessie_reference_guard_owner;
GRANT EXECUTE ON FUNCTION security.session_source_metadata(jsonb) TO nessie_reference_guard_owner;
GRANT EXECUTE ON FUNCTION security.current_control() TO nessie_reference_guard_owner;
GRANT UPDATE(last_erased_at,next_erasure_at) ON public.model_subscription_vault_tombstones TO nessie_dispatch_broker_owner;
GRANT SELECT(reservation_state) ON security.subscription_credential_origins TO nessie_dispatch_broker_owner;
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_browsers";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_cards";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_delegations";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_mailbox_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_reminders";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_ticket_work";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_trigger_deliveries";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_triggers";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agents";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."approval_requests";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."board_sources";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."browser_personal_access_grants";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."budget_reservations";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."calls";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."cloud_browser_sessions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_connections";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_contact_identities";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_customer_import_batches";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_endpoints";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_meta_page_connections";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_subscriptions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."dashboard_data_sources";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."email_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."execution_leases";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."executor_conversation_leases";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."executor_standing_policies";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."executors";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."gmail_draft_actions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."local_inference_attempts";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."local_inference_frames";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."mailbox_send_actions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."message_embeddings";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."model_subscription_vault_tombstones";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."product_integration_runs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."product_team_enablements";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."projects";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."push_send_claims";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."queue_jobs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."realtime_events";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."run_document_sessions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."run_thread_pending_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."runs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."spreadsheet_heads";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."task_embeddings";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."task_sets";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."tasks";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."user_push_surface_presence";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."workflow_runs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."workflow_step_runs";
CREATE OR REPLACE FUNCTION security.dispatch_candidate_rows(
 input_kind text,input_variant text,target_key text,eligible boolean
) RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE
 SET search_path=pg_catalog,security AS $candidates$
BEGIN
 IF input_kind='executor_status_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "active_connection_epoch","authorization_revision","id","isolation_state","last_seen_at","organization_id","removed_at","status","team_id","updated_at",(removed_at IS NULL AND ((status = 'online' AND (last_seen_at IS NULL OR last_seen_at < now() - interval '60 seconds')) OR (status = 'offline' AND updated_at >= now() - interval '60 seconds'))) AS due FROM public."executors" WHERE "executors".isolation_state='active' AND "executors".organization_id IS NOT NULL AND "executors".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','executor_status_expiry','sourceVariant','primary','targetTable','executors','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('active_connection_epoch',r."active_connection_epoch",'authorization_revision',r."authorization_revision",'id',r."id",'isolation_state',r."isolation_state",'last_seen_at',r."last_seen_at",'organization_id',r."organization_id",'removed_at',r."removed_at",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='executor_status_expiry' AND target.source_variant='primary'
     AND target.target_table='executors' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='task_set_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "current_item_id","delivery_status","id","isolation_state","next_attempt_at","organization_id","owner_user_id","revision","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id",(next_attempt_at <= now() AND (status IN ('running','waiting','importing') OR current_item_id IS NOT NULL OR (status = 'completed' AND delivery_status = 'pending'))) AS due FROM public."task_sets" WHERE "task_sets".isolation_state='active' AND "task_sets".organization_id IS NOT NULL AND "task_sets".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','task_set_due','sourceVariant','primary','targetTable','task_sets','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('current_item_id',r."current_item_id",'delivery_status',r."delivery_status",'id',r."id",'isolation_state',r."isolation_state",'next_attempt_at',r."next_attempt_at",'organization_id',r."organization_id",'owner_user_id',r."owner_user_id",'revision',r."revision",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='task_set_due' AND target.source_variant='primary'
     AND target.target_table='task_sets' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='ticket_work_reconcile' AND input_variant='ticket_work' THEN
  RETURN QUERY WITH root AS (SELECT "awaiting_answer_at","executor_id","id","isolation_state","last_wake_at","organization_id","policy_id","source_authority_fence","source_authority_generation","source_authority_ref","started_by_user_id","status","team_id","updated_at","wake_count",(status IN ('queued','active','parked','waiting_machine')) AS due FROM public."agent_ticket_work" WHERE "agent_ticket_work".isolation_state='active' AND "agent_ticket_work".organization_id IS NOT NULL AND "agent_ticket_work".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','ticket_work_reconcile','sourceVariant','ticket_work','targetTable','agent_ticket_work','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('awaiting_answer_at',r."awaiting_answer_at",'executor_id',r."executor_id",'id',r."id",'isolation_state',r."isolation_state",'last_wake_at',r."last_wake_at",'organization_id',r."organization_id",'policy_id',r."policy_id",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'started_by_user_id',r."started_by_user_id",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at",'wake_count',r."wake_count"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='ticket_work_reconcile' AND target.source_variant='ticket_work'
     AND target.target_table='agent_ticket_work' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='ticket_work_reconcile' AND input_variant='ticket_policy' THEN
  RETURN QUERY WITH root AS (SELECT "author_user_id","confirmed_at","id","isolation_state","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","trigger_id","updated_at",(status IN ('preparing','live','suspended')) AS due FROM public."executor_standing_policies" WHERE "executor_standing_policies".isolation_state='active' AND "executor_standing_policies".organization_id IS NOT NULL AND "executor_standing_policies".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','ticket_work_reconcile','sourceVariant','ticket_policy','targetTable','executor_standing_policies','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('author_user_id',r."author_user_id",'confirmed_at',r."confirmed_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'trigger_id',r."trigger_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='ticket_work_reconcile' AND target.source_variant='ticket_policy'
     AND target.target_table='executor_standing_policies' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='ticket_work_reconcile' AND input_variant='ticket_dead_job' THEN
  RETURN QUERY WITH root AS (SELECT "authorizer_user_id","enqueued_at","id","isolation_state","organization_id","source_authority_fence","source_authority_kind","source_authority_ref","status","team_id","topic",(status = 'dead' AND topic IN ('trigger.ticket.dispatch','ticket-work.thread-message','ticket-work.session') AND enqueued_at >= now() - interval '24 hours') AS due FROM public."queue_jobs" WHERE "queue_jobs".isolation_state='active' AND "queue_jobs".organization_id IS NOT NULL AND "queue_jobs".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','ticket_work_reconcile','sourceVariant','ticket_dead_job','targetTable','queue_jobs','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('authorizer_user_id',r."authorizer_user_id",'enqueued_at',r."enqueued_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'source_authority_fence',r."source_authority_fence",'source_authority_kind',r."source_authority_kind",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'topic',r."topic"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='ticket_work_reconcile' AND target.source_variant='ticket_dead_job'
     AND target.target_table='queue_jobs' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='scheduled_trigger_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "enabled","health_revision","id","isolation_state","next_run_at","organization_id","scheduler_claimed_at","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","type","updated_at",(enabled AND status = 'active' AND type IN ('scheduled','interval') AND next_run_at <= now() AND (scheduler_claimed_at IS NULL OR scheduler_claimed_at < now() - interval '60 seconds')) AS due FROM public."agent_triggers" WHERE "agent_triggers".isolation_state='active' AND "agent_triggers".organization_id IS NOT NULL AND "agent_triggers".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','scheduled_trigger_due','sourceVariant','primary','targetTable','agent_triggers','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('enabled',r."enabled",'health_revision',r."health_revision",'id',r."id",'isolation_state',r."isolation_state",'next_run_at',r."next_run_at",'organization_id',r."organization_id",'scheduler_claimed_at',r."scheduler_claimed_at",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'type',r."type",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='scheduled_trigger_due' AND target.source_variant='primary'
     AND target.target_table='agent_triggers' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='agent_reminder_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_by_run_id","due_at","id","isolation_state","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id",(status = 'pending' AND due_at <= now()) AS due FROM public."agent_reminders" WHERE "agent_reminders".isolation_state='active' AND "agent_reminders".organization_id IS NOT NULL AND "agent_reminders".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','agent_reminder_due','sourceVariant','primary','targetTable','agent_reminders','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('created_by_run_id',r."created_by_run_id",'due_at',r."due_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='agent_reminder_due' AND target.source_variant='primary'
     AND target.target_table='agent_reminders' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='gmail_send_due' AND input_variant='gmail_action' THEN
  RETURN QUERY WITH root AS (SELECT "claimed_at","id","isolation_state","organization_id","owner_user_id","revision","send_after","source_authority_fence","source_authority_generation","source_authority_ref","state","team_id",((state = 'sending' AND (send_after <= now() OR (send_after IS NULL AND claimed_at < now() - interval '2 minutes'))) OR (state IN ('creating','updating','dispatching') AND claimed_at < now() - interval '2 minutes')) AS due FROM public."gmail_draft_actions" WHERE "gmail_draft_actions".isolation_state='active' AND "gmail_draft_actions".organization_id IS NOT NULL AND "gmail_draft_actions".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','gmail_send_due','sourceVariant','gmail_action','targetTable','gmail_draft_actions','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('claimed_at',r."claimed_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'owner_user_id',r."owner_user_id",'revision',r."revision",'send_after',r."send_after",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'state',r."state",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='gmail_send_due' AND target.source_variant='gmail_action'
     AND target.target_table='gmail_draft_actions' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='gmail_send_due' AND input_variant='mailbox_send_action' THEN
  RETURN QUERY WITH root AS (SELECT "claimed_at","id","isolation_state","organization_id","owner_user_id","source_authority_fence","source_authority_generation","source_authority_ref","state","team_id","updated_at",(state = 'dispatching' AND claimed_at < now() - interval '2 minutes') AS due FROM public."mailbox_send_actions" WHERE "mailbox_send_actions".isolation_state='active' AND "mailbox_send_actions".organization_id IS NOT NULL AND "mailbox_send_actions".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','gmail_send_due','sourceVariant','mailbox_send_action','targetTable','mailbox_send_actions','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('claimed_at',r."claimed_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'owner_user_id',r."owner_user_id",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'state',r."state",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='gmail_send_due' AND target.source_variant='mailbox_send_action'
     AND target.target_table='mailbox_send_actions' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='active_call_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "channel_id","id","isolation_state","organization_id","revision","started_at","status","team_id",(status = 'active') AS due FROM public."calls" WHERE "calls".isolation_state='active' AND "calls".organization_id IS NOT NULL AND "calls".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','active_call_expiry','sourceVariant','primary','targetTable','calls','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('channel_id',r."channel_id",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'revision',r."revision",'started_at',r."started_at",'status',r."status",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='active_call_expiry' AND target.source_variant='primary'
     AND target.target_table='calls' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='dashboard_source_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "archived_at","authority_user_id","claimed_at","id","isolation_state","kind","next_run_at","organization_id","refresh_mode","source_authority_fence","source_authority_generation","source_authority_ref","team_id","updated_at",(kind = 'http' AND refresh_mode = 'interval' AND archived_at IS NULL AND next_run_at <= now() AND (claimed_at IS NULL OR claimed_at < now() - interval '15 minutes')) AS due FROM public."dashboard_data_sources" WHERE "dashboard_data_sources".isolation_state='active' AND "dashboard_data_sources".organization_id IS NOT NULL AND "dashboard_data_sources".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','dashboard_source_due','sourceVariant','primary','targetTable','dashboard_data_sources','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('archived_at',r."archived_at",'authority_user_id',r."authority_user_id",'claimed_at',r."claimed_at",'id',r."id",'isolation_state',r."isolation_state",'kind',r."kind",'next_run_at',r."next_run_at",'organization_id',r."organization_id",'refresh_mode',r."refresh_mode",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='dashboard_source_due' AND target.source_variant='primary'
     AND target.target_table='dashboard_data_sources' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='board_source_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "claimed_at","created_by_user_id","health_revision","health_state","id","isolation_state","next_run_at","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","team_id","updated_at",(health_state NOT IN ('paused','owner_inactive') AND next_run_at <= now() AND (claimed_at IS NULL OR claimed_at < now() - interval '10 minutes')) AS due FROM public."board_sources" WHERE "board_sources".isolation_state='active' AND "board_sources".organization_id IS NOT NULL AND "board_sources".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','board_source_due','sourceVariant','primary','targetTable','board_sources','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('claimed_at',r."claimed_at",'created_by_user_id',r."created_by_user_id",'health_revision',r."health_revision",'health_state',r."health_state",'id',r."id",'isolation_state',r."isolation_state",'next_run_at',r."next_run_at",'organization_id',r."organization_id",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='board_source_due' AND target.source_variant='primary'
     AND target.target_table='board_sources' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='board_webhook_renew_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_by_user_id","health_revision","health_state","id","isolation_state","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","team_id","updated_at","webhook_expires_at",(health_state NOT IN ('paused','owner_inactive') AND webhook_expires_at <= now() + interval '3 days') AS due FROM public."board_sources" WHERE "board_sources".isolation_state='active' AND "board_sources".organization_id IS NOT NULL AND "board_sources".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','board_webhook_renew_due','sourceVariant','primary','targetTable','board_sources','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('created_by_user_id',r."created_by_user_id",'health_revision',r."health_revision",'health_state',r."health_state",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'team_id',r."team_id",'updated_at',r."updated_at",'webhook_expires_at',r."webhook_expires_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='board_webhook_renew_due' AND target.source_variant='primary'
     AND target.target_table='board_sources' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='workflow_step_reap' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "deadline_at","id","isolation_state","lease_expires_at","organization_id","status","team_id","updated_at","workflow_run_id",(status = 'running' AND (lease_expires_at <= now() OR deadline_at <= now())) AS due FROM public."workflow_step_runs" WHERE "workflow_step_runs".isolation_state='active' AND "workflow_step_runs".organization_id IS NOT NULL AND "workflow_step_runs".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)),p0_rows AS (SELECT "id","isolation_state","organization_id","status","team_id",(status IN ('pending','running')) AS due FROM public."workflow_runs"), selected AS (
   SELECT jsonb_build_object('kind','workflow_step_reap','sourceVariant','primary','targetTable','workflow_step_runs','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('deadline_at',r."deadline_at",'id',r."id",'isolation_state',r."isolation_state",'lease_expires_at',r."lease_expires_at",'organization_id',r."organization_id",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at",'workflow_run_id',r."workflow_run_id") || jsonb_build_object('workflow_runs',jsonb_build_object('id',p0."id",'isolation_state',p0."isolation_state",'organization_id',p0."organization_id",'status',p0."status",'team_id',p0."team_id")))) AS data FROM root r LEFT JOIN p0_rows p0 ON p0.id=r."workflow_run_id" LEFT JOIN security.sweep_target_refs target
    ON target.kind='workflow_step_reap' AND target.source_variant='primary'
     AND target.target_table='workflow_step_runs' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE (p0.id IS NULL OR (p0.isolation_state='active' AND p0.organization_id IS NOT NULL AND p0.team_id IS NOT NULL AND p0.organization_id=r.organization_id AND p0.team_id=r.team_id)) AND (NOT eligible OR ((r.due AND COALESCE(p0.due,false)) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='budget_reservation_settle' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","id","isolation_state","organization_id","run_id","team_id",(true) AS due FROM public."budget_reservations" WHERE "budget_reservations".isolation_state='active' AND "budget_reservations".organization_id IS NOT NULL AND "budget_reservations".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)),p0_rows AS (SELECT "id","isolation_state","organization_id","status","team_id",(status IN ('completed','failed','cancelled')) AS due FROM public."runs"), selected AS (
   SELECT jsonb_build_object('kind','budget_reservation_settle','sourceVariant','primary','targetTable','budget_reservations','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'run_id',r."run_id",'team_id',r."team_id") || jsonb_build_object('runs',jsonb_build_object('id',p0."id",'isolation_state',p0."isolation_state",'organization_id',p0."organization_id",'status',p0."status",'team_id',p0."team_id")))) AS data FROM root r LEFT JOIN p0_rows p0 ON p0.id=r."run_id" LEFT JOIN security.sweep_target_refs target
    ON target.kind='budget_reservation_settle' AND target.source_variant='primary'
     AND target.target_table='budget_reservations' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE (p0.id IS NULL OR (p0.isolation_state='active' AND p0.organization_id IS NOT NULL AND p0.team_id IS NOT NULL AND p0.organization_id=r.organization_id AND p0.team_id=r.team_id)) AND (NOT eligible OR ((r.due AND COALESCE(p0.due,false)) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='push_claim_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "claimed_at","id","isolation_state","organization_id","state","team_id",(claimed_at < now() - interval '24 hours') AS due FROM public."push_send_claims" WHERE "push_send_claims".isolation_state='active' AND "push_send_claims".organization_id IS NOT NULL AND "push_send_claims".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','push_claim_expiry','sourceVariant','primary','targetTable','push_send_claims','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('claimed_at',r."claimed_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'state',r."state",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='push_claim_expiry' AND target.source_variant='primary'
     AND target.target_table='push_send_claims' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='document_session_reap' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "claim_token","id","isolation_state","organization_id","run_id","status","team_id","thread_id","updated_at",(status IN ('streaming','saving') AND updated_at < now() - interval '5 minutes') AS due FROM public."run_document_sessions" WHERE "run_document_sessions".isolation_state='active' AND "run_document_sessions".organization_id IS NOT NULL AND "run_document_sessions".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)),p0_rows AS (SELECT "executor_heartbeat_at","executor_token","id","isolation_state","organization_id","status","team_id",(status NOT IN ('pending','waiting_approval','waiting_input')) AS due FROM public."runs"), selected AS (
   SELECT jsonb_build_object('kind','document_session_reap','sourceVariant','primary','targetTable','run_document_sessions','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('claim_token',r."claim_token",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'run_id',r."run_id",'status',r."status",'team_id',r."team_id",'thread_id',r."thread_id",'updated_at',r."updated_at") || jsonb_build_object('runs',jsonb_build_object('executor_heartbeat_at',p0."executor_heartbeat_at",'executor_token',p0."executor_token",'id',p0."id",'isolation_state',p0."isolation_state",'organization_id',p0."organization_id",'status',p0."status",'team_id',p0."team_id")))) AS data FROM root r LEFT JOIN p0_rows p0 ON p0.id=r."run_id" LEFT JOIN security.sweep_target_refs target
    ON target.kind='document_session_reap' AND target.source_variant='primary'
     AND target.target_table='run_document_sessions' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE (p0.id IS NULL OR (p0.isolation_state='active' AND p0.organization_id IS NOT NULL AND p0.team_id IS NOT NULL AND p0.organization_id=r.organization_id AND p0.team_id=r.team_id)) AND (NOT eligible OR ((r.due AND COALESCE(p0.due,false)) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='cloud_browser_expiry' AND input_variant='browser_session' THEN
  RETURN QUERY WITH root AS (SELECT "agent_browser_id","browserbase_session_id","connection_id","expires_at","id","isolation_state","organization_id","run_id","status","team_id","updated_at",(status IN ('allocating','active','releasing','unknown') AND expires_at <= now()) AS due FROM public."cloud_browser_sessions" WHERE "cloud_browser_sessions".isolation_state='active' AND "cloud_browser_sessions".organization_id IS NOT NULL AND "cloud_browser_sessions".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','cloud_browser_expiry','sourceVariant','browser_session','targetTable','cloud_browser_sessions','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('agent_browser_id',r."agent_browser_id",'browserbase_session_id',r."browserbase_session_id",'connection_id',r."connection_id",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'run_id',r."run_id",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='cloud_browser_expiry' AND target.source_variant='browser_session'
     AND target.target_table='cloud_browser_sessions' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='cloud_browser_expiry' AND input_variant='browser_personal_grant' THEN
  RETURN QUERY WITH root AS (SELECT "expires_at","id","isolation_state","organization_id","session_id","status","team_id","updated_at",(status IN ('pending','active') AND expires_at <= now()) AS due FROM public."browser_personal_access_grants" WHERE "browser_personal_access_grants".isolation_state='active' AND "browser_personal_access_grants".organization_id IS NOT NULL AND "browser_personal_access_grants".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','cloud_browser_expiry','sourceVariant','browser_personal_grant','targetTable','browser_personal_access_grants','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'session_id',r."session_id",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='cloud_browser_expiry' AND target.source_variant='browser_personal_grant'
     AND target.target_table='browser_personal_access_grants' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='browser_control_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "control_claimed_at","controlled_by_user_id","id","isolation_state","organization_id","status","team_id","updated_at",(controlled_by_user_id IS NOT NULL AND control_claimed_at < now() - interval '90 seconds') AS due FROM public."cloud_browser_sessions" WHERE "cloud_browser_sessions".isolation_state='active' AND "cloud_browser_sessions".organization_id IS NOT NULL AND "cloud_browser_sessions".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','browser_control_expiry','sourceVariant','primary','targetTable','cloud_browser_sessions','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('control_claimed_at',r."control_claimed_at",'controlled_by_user_id',r."controlled_by_user_id",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='browser_control_expiry' AND target.source_variant='primary'
     AND target.target_table='cloud_browser_sessions' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='deleted_agent_browser_reconcile' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "browserbase_context_id","connection_id","id","isolation_state","organization_id","status","team_id","tombstoned_at","updated_at",(status = 'tombstoned' OR (status = 'deleting' AND updated_at < now() - interval '10 minutes')) AS due FROM public."agent_browsers" WHERE "agent_browsers".isolation_state='active' AND "agent_browsers".organization_id IS NOT NULL AND "agent_browsers".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','deleted_agent_browser_reconcile','sourceVariant','primary','targetTable','agent_browsers','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('browserbase_context_id',r."browserbase_context_id",'connection_id',r."connection_id",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'status',r."status",'team_id',r."team_id",'tombstoned_at',r."tombstoned_at",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='deleted_agent_browser_reconcile' AND target.source_variant='primary'
     AND target.target_table='agent_browsers' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 10)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='failed_trigger_delivery' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","id","isolation_state","next_retry_at","organization_id","retry_count","source_authority_fence","source_authority_ref","status","team_id","trigger_id",(status = 'failed' AND next_retry_at <= now() AND retry_count < 5) AS due FROM public."agent_trigger_deliveries" WHERE "agent_trigger_deliveries".isolation_state='active' AND "agent_trigger_deliveries".organization_id IS NOT NULL AND "agent_trigger_deliveries".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','failed_trigger_delivery','sourceVariant','primary','targetTable','agent_trigger_deliveries','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('created_at',r."created_at",'id',r."id",'isolation_state',r."isolation_state",'next_retry_at',r."next_retry_at",'organization_id',r."organization_id",'retry_count',r."retry_count",'source_authority_fence',r."source_authority_fence",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'trigger_id',r."trigger_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='failed_trigger_delivery' AND target.source_variant='primary'
     AND target.target_table='agent_trigger_deliveries' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 10)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='mailbox_lease_reclaim' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "attempts","claimed_at","delivered_at","id","isolation_state","organization_id","status","team_id",(status = 'processing' AND delivered_at IS NULL AND claimed_at < now() - interval '60 seconds') AS due FROM public."agent_mailbox_messages" WHERE "agent_mailbox_messages".isolation_state='active' AND "agent_mailbox_messages".organization_id IS NOT NULL AND "agent_mailbox_messages".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','mailbox_lease_reclaim','sourceVariant','primary','targetTable','agent_mailbox_messages','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('attempts',r."attempts",'claimed_at',r."claimed_at",'delivered_at',r."delivered_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'status',r."status",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='mailbox_lease_reclaim' AND target.source_variant='primary'
     AND target.target_table='agent_mailbox_messages' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='stale_comms_reply' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "client_request_id","conversation_id","created_at","delivery_state","dispatched_at","id","isolation_state","kind","organization_id","send_action_id","stream_id","team_id",(kind = 'outbound' AND client_request_id IS NOT NULL AND delivery_state IN ('pending','dispatching') AND created_at <= now() - interval '2 minutes') AS due FROM public."comms_messages" WHERE "comms_messages".isolation_state='active' AND "comms_messages".organization_id IS NOT NULL AND "comms_messages".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','stale_comms_reply','sourceVariant','primary','targetTable','comms_messages','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('client_request_id',r."client_request_id",'conversation_id',r."conversation_id",'created_at',r."created_at",'delivery_state',r."delivery_state",'dispatched_at',r."dispatched_at",'id',r."id",'isolation_state',r."isolation_state",'kind',r."kind",'organization_id',r."organization_id",'send_action_id',r."send_action_id",'stream_id',r."stream_id",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='stale_comms_reply' AND target.source_variant='primary'
     AND target.target_table='comms_messages' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='agent_delegation_reconcile' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "delivered_at","id","isolation_state","organization_id","parent_run_id","source_authority_fence","source_authority_ref","status","team_id","updated_at",(delivered_at IS NULL) AS due FROM public."agent_delegations" WHERE "agent_delegations".isolation_state='active' AND "agent_delegations".organization_id IS NOT NULL AND "agent_delegations".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','agent_delegation_reconcile','sourceVariant','primary','targetTable','agent_delegations','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('delivered_at',r."delivered_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'parent_run_id',r."parent_run_id",'source_authority_fence',r."source_authority_fence",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='agent_delegation_reconcile' AND target.source_variant='primary'
     AND target.target_table='agent_delegations' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 32)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='mailbox_dispatch' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "attempts","claimed_at","id","isolation_state","organization_id","source_authority_fence","source_authority_ref","status","team_id","to_agent_id","updated_at","visible_at",(status = 'queued' AND visible_at <= now() AND to_agent_id IS NOT NULL) AS due FROM public."agent_mailbox_messages" WHERE "agent_mailbox_messages".isolation_state='active' AND "agent_mailbox_messages".organization_id IS NOT NULL AND "agent_mailbox_messages".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','mailbox_dispatch','sourceVariant','primary','targetTable','agent_mailbox_messages','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('attempts',r."attempts",'claimed_at',r."claimed_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'source_authority_fence',r."source_authority_fence",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'to_agent_id',r."to_agent_id",'updated_at',r."updated_at",'visible_at',r."visible_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='mailbox_dispatch' AND target.source_variant='primary'
     AND target.target_table='agent_mailbox_messages' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 10)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='execution_lease_renew' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "acknowledged_at","expires_at","id","isolation_state","organization_id","runner_id","status","team_id",(status = 'acknowledged') AS due FROM public."execution_leases" WHERE "execution_leases".isolation_state='active' AND "execution_leases".organization_id IS NOT NULL AND "execution_leases".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','execution_lease_renew','sourceVariant','primary','targetTable','execution_leases','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('acknowledged_at',r."acknowledged_at",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'runner_id',r."runner_id",'status',r."status",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='execution_lease_renew' AND target.source_variant='primary'
     AND target.target_table='execution_leases' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='execution_lease_expire' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "expires_at","id","instance_id","isolation_state","organization_id","runner_id","status","team_id",(status IN ('issued','acknowledged') AND expires_at < now()) AS due FROM public."execution_leases" WHERE "execution_leases".isolation_state='active' AND "execution_leases".organization_id IS NOT NULL AND "execution_leases".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','execution_lease_expire','sourceVariant','primary','targetTable','execution_leases','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('expires_at',r."expires_at",'id',r."id",'instance_id',r."instance_id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'runner_id',r."runner_id",'status',r."status",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='execution_lease_expire' AND target.source_variant='primary'
     AND target.target_table='execution_leases' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='dead_queue_job_expire' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "attempt","id","isolation_state","locked_until","max_attempts","organization_id","status","team_id","topic",(status = 'processing' AND locked_until < now() AND attempt >= max_attempts) AS due FROM public."queue_jobs" WHERE "queue_jobs".isolation_state='active' AND "queue_jobs".organization_id IS NOT NULL AND "queue_jobs".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','dead_queue_job_expire','sourceVariant','primary','targetTable','queue_jobs','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('attempt',r."attempt",'id',r."id",'isolation_state',r."isolation_state",'locked_until',r."locked_until",'max_attempts',r."max_attempts",'organization_id',r."organization_id",'status',r."status",'team_id',r."team_id",'topic',r."topic"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='dead_queue_job_expire' AND target.source_variant='primary'
     AND target.target_table='queue_jobs' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='pending_thread_batch' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "agent_id","created_at","isolation_state","organization_id","seq","source_authority_fence","source_authority_ref","team_id","thread_id",(true) AS due FROM public."run_thread_pending_messages" WHERE "run_thread_pending_messages".isolation_state='active' AND "run_thread_pending_messages".organization_id IS NOT NULL AND "run_thread_pending_messages".team_id IS NOT NULL AND (target_key IS NULL OR "seq"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','pending_thread_batch','sourceVariant','primary','targetTable','run_thread_pending_messages','targetKey',r."seq"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('agent_id',r."agent_id",'created_at',r."created_at",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'seq',r."seq",'source_authority_fence',r."source_authority_fence",'source_authority_ref',r."source_authority_ref",'team_id',r."team_id",'thread_id',r."thread_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='pending_thread_batch' AND target.source_variant='primary'
     AND target.target_table='run_thread_pending_messages' AND target.target_key=r."seq"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."seq" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='comms_subscription_renew' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "connection_id","expires_at","id","isolation_state","organization_id","provider","source_authority_fence","source_authority_ref","status","team_id","updated_at",(status = 'active' AND expires_at <= now() + interval '24 hours') AS due FROM public."comms_subscriptions" WHERE "comms_subscriptions".isolation_state='active' AND "comms_subscriptions".organization_id IS NOT NULL AND "comms_subscriptions".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','comms_subscription_renew','sourceVariant','primary','targetTable','comms_subscriptions','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('connection_id',r."connection_id",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'provider',r."provider",'source_authority_fence',r."source_authority_fence",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='comms_subscription_renew' AND target.source_variant='primary'
     AND target.target_table='comms_subscriptions' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='comms_incremental_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "id","initial_sync_completed_at","isolation_state","last_successful_sync_at","organization_id","owner_user_id","provider","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","updated_at",(status = 'active' AND initial_sync_completed_at IS NOT NULL) AS due FROM public."comms_connections" WHERE "comms_connections".isolation_state='active' AND "comms_connections".organization_id IS NOT NULL AND "comms_connections".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','comms_incremental_due','sourceVariant','primary','targetTable','comms_connections','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('id',r."id",'initial_sync_completed_at',r."initial_sync_completed_at",'isolation_state',r."isolation_state",'last_successful_sync_at',r."last_successful_sync_at",'organization_id',r."organization_id",'owner_user_id',r."owner_user_id",'provider',r."provider",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='comms_incremental_due' AND target.source_variant='primary'
     AND target.target_table='comms_connections' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='comms_endpoint_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "health_revision","id","isolation_state","last_sync_attempt_at","monitor_user_id","organization_id","provider","source_authority_fence","source_authority_generation","source_authority_ref","status","sync_lease_until","team_id","updated_at",(provider = 'email' AND status IN ('active','read_only') AND monitor_user_id IS NOT NULL AND (sync_lease_until IS NULL OR sync_lease_until <= now())) AS due FROM public."comms_endpoints" WHERE "comms_endpoints".isolation_state='active' AND "comms_endpoints".organization_id IS NOT NULL AND "comms_endpoints".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','comms_endpoint_due','sourceVariant','primary','targetTable','comms_endpoints','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('health_revision',r."health_revision",'id',r."id",'isolation_state',r."isolation_state",'last_sync_attempt_at',r."last_sync_attempt_at",'monitor_user_id',r."monitor_user_id",'organization_id',r."organization_id",'provider',r."provider",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'sync_lease_until',r."sync_lease_until",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='comms_endpoint_due' AND target.source_variant='primary'
     AND target.target_table='comms_endpoints' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='deleted_message_embedding' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "id","isolation_state","message_id","organization_id","status","team_id","updated_at",(true) AS due FROM public."message_embeddings" WHERE "message_embeddings".isolation_state='active' AND "message_embeddings".organization_id IS NOT NULL AND "message_embeddings".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)),p0_rows AS (SELECT "deleted_at","id","isolation_state","organization_id","team_id",(id IS NULL OR deleted_at IS NOT NULL) AS due FROM public."messages"), selected AS (
   SELECT jsonb_build_object('kind','deleted_message_embedding','sourceVariant','primary','targetTable','message_embeddings','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('id',r."id",'isolation_state',r."isolation_state",'message_id',r."message_id",'organization_id',r."organization_id",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at") || jsonb_build_object('messages',jsonb_build_object('deleted_at',p0."deleted_at",'id',p0."id",'isolation_state',p0."isolation_state",'organization_id',p0."organization_id",'team_id',p0."team_id")))) AS data FROM root r LEFT JOIN p0_rows p0 ON p0.id=r."message_id" LEFT JOIN security.sweep_target_refs target
    ON target.kind='deleted_message_embedding' AND target.source_variant='primary'
     AND target.target_table='message_embeddings' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE (p0.id IS NULL OR (p0.isolation_state='active' AND p0.organization_id IS NOT NULL AND p0.team_id IS NOT NULL AND p0.organization_id=r.organization_id AND p0.team_id=r.team_id)) AND (NOT eligible OR ((r.due AND COALESCE(p0.due,true)) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='deleted_task_embedding' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "id","isolation_state","organization_id","status","task_id","team_id","updated_at",(true) AS due FROM public."task_embeddings" WHERE "task_embeddings".isolation_state='active' AND "task_embeddings".organization_id IS NOT NULL AND "task_embeddings".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)),p0_rows AS (SELECT "id","isolation_state","organization_id","project_id","team_id",(id IS NULL OR project_id IS NULL) AS due FROM public."tasks"),p1_rows AS (SELECT "channel_root","deleted_at","id","isolation_state","organization_id","team_id",(id IS NULL OR deleted_at IS NOT NULL OR channel_root) AS due FROM public."projects"), selected AS (
   SELECT jsonb_build_object('kind','deleted_task_embedding','sourceVariant','primary','targetTable','task_embeddings','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'status',r."status",'task_id',r."task_id",'team_id',r."team_id",'updated_at',r."updated_at") || jsonb_build_object('tasks',jsonb_build_object('id',p0."id",'isolation_state',p0."isolation_state",'organization_id',p0."organization_id",'project_id',p0."project_id",'team_id',p0."team_id")) || jsonb_build_object('projects',jsonb_build_object('channel_root',p1."channel_root",'deleted_at',p1."deleted_at",'id',p1."id",'isolation_state',p1."isolation_state",'organization_id',p1."organization_id",'team_id',p1."team_id")))) AS data FROM root r LEFT JOIN p0_rows p0 ON p0.id=r."task_id" LEFT JOIN p1_rows p1 ON p1.id=p0."project_id" LEFT JOIN security.sweep_target_refs target
    ON target.kind='deleted_task_embedding' AND target.source_variant='primary'
     AND target.target_table='task_embeddings' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE (p0.id IS NULL OR (p0.isolation_state='active' AND p0.organization_id IS NOT NULL AND p0.team_id IS NOT NULL AND p0.organization_id=r.organization_id AND p0.team_id=r.team_id)) AND (p1.id IS NULL OR (p1.isolation_state='active' AND p1.organization_id IS NOT NULL AND p1.team_id IS NOT NULL AND p1.organization_id=r.organization_id AND p1.team_id=r.team_id)) AND (NOT eligible OR ((r.due AND (COALESCE(p0.due,true) OR COALESCE(p1.due,true))) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='pending_message_embedding' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","deleted_at","edited_at","id","isolation_state","organization_id","role","team_id","thread_id",(deleted_at IS NULL AND role IN ('user','assistant')) AS due FROM public."messages" WHERE "messages".isolation_state='active' AND "messages".organization_id IS NOT NULL AND "messages".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','pending_message_embedding','sourceVariant','primary','targetTable','messages','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'deleted_at',r."deleted_at",'edited_at',r."edited_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'role',r."role",'team_id',r."team_id",'thread_id',r."thread_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='pending_message_embedding' AND target.source_variant='primary'
     AND target.target_table='messages' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='pending_task_embedding' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","id","isolation_state","organization_id","project_id","team_id","updated_at",(project_id IS NOT NULL) AS due FROM public."tasks" WHERE "tasks".isolation_state='active' AND "tasks".organization_id IS NOT NULL AND "tasks".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)),p0_rows AS (SELECT "channel_root","deleted_at","id","isolation_state","organization_id","team_id",(deleted_at IS NULL AND NOT channel_root) AS due FROM public."projects"), selected AS (
   SELECT jsonb_build_object('kind','pending_task_embedding','sourceVariant','primary','targetTable','tasks','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'project_id',r."project_id",'team_id',r."team_id",'updated_at',r."updated_at") || jsonb_build_object('projects',jsonb_build_object('channel_root',p0."channel_root",'deleted_at',p0."deleted_at",'id',p0."id",'isolation_state',p0."isolation_state",'organization_id',p0."organization_id",'team_id',p0."team_id")))) AS data FROM root r LEFT JOIN p0_rows p0 ON p0.id=r."project_id" LEFT JOIN security.sweep_target_refs target
    ON target.kind='pending_task_embedding' AND target.source_variant='primary'
     AND target.target_table='tasks' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE (p0.id IS NULL OR (p0.isolation_state='active' AND p0.organization_id IS NOT NULL AND p0.team_id IS NOT NULL AND p0.organization_id=r.organization_id AND p0.team_id=r.team_id)) AND (NOT eligible OR ((r.due AND COALESCE(p0.due,false)) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='executor_conversation_lease' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "absolute_expires_at","actor_user_id","agent_id","ended_at","executor_id","id","idle_expires_at","isolation_state","last_used_at","organization_id","team_id",(ended_at IS NULL AND (idle_expires_at <= now() OR absolute_expires_at <= now())) AS due FROM public."executor_conversation_leases" WHERE "executor_conversation_leases".isolation_state='active' AND "executor_conversation_leases".organization_id IS NOT NULL AND "executor_conversation_leases".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','executor_conversation_lease','sourceVariant','primary','targetTable','executor_conversation_leases','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('absolute_expires_at',r."absolute_expires_at",'actor_user_id',r."actor_user_id",'agent_id',r."agent_id",'ended_at',r."ended_at",'executor_id',r."executor_id",'id',r."id",'idle_expires_at',r."idle_expires_at",'isolation_state',r."isolation_state",'last_used_at',r."last_used_at",'organization_id',r."organization_id",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='executor_conversation_lease' AND target.source_variant='primary'
     AND target.target_table='executor_conversation_leases' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='spreadsheet_idle_compact' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "batches_since_snapshot","engine_version","head_seq","isolation_state","last_op_at","organization_id","page_id","snapshot_seq","team_id","updated_at",(batches_since_snapshot > 0 AND last_op_at IS NOT NULL) AS due FROM public."spreadsheet_heads" WHERE "spreadsheet_heads".isolation_state='active' AND "spreadsheet_heads".organization_id IS NOT NULL AND "spreadsheet_heads".team_id IS NOT NULL AND (target_key IS NULL OR "page_id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','spreadsheet_idle_compact','sourceVariant','primary','targetTable','spreadsheet_heads','targetKey',r."page_id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('batches_since_snapshot',r."batches_since_snapshot",'engine_version',r."engine_version",'head_seq',r."head_seq",'isolation_state',r."isolation_state",'last_op_at',r."last_op_at",'organization_id',r."organization_id",'page_id',r."page_id",'snapshot_seq',r."snapshot_seq",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='spreadsheet_idle_compact' AND target.source_variant='primary'
     AND target.target_table='spreadsheet_heads' AND target.target_key=r."page_id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."page_id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='spreadsheet_journal_prune' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "hot_snapshot_seq","isolation_state","organization_id","page_id","snapshot_seq","team_id","updated_at",(snapshot_seq > 0) AS due FROM public."spreadsheet_heads" WHERE "spreadsheet_heads".isolation_state='active' AND "spreadsheet_heads".organization_id IS NOT NULL AND "spreadsheet_heads".team_id IS NOT NULL AND (target_key IS NULL OR "page_id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','spreadsheet_journal_prune','sourceVariant','primary','targetTable','spreadsheet_heads','targetKey',r."page_id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('hot_snapshot_seq',r."hot_snapshot_seq",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'page_id',r."page_id",'snapshot_seq',r."snapshot_seq",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='spreadsheet_journal_prune' AND target.source_variant='primary'
     AND target.target_table='spreadsheet_heads' AND target.target_key=r."page_id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."page_id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='spreadsheet_engine_migrate' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "engine_version","isolation_state","organization_id","page_id","snapshot_seq","team_id","updated_at",(true) AS due FROM public."spreadsheet_heads" WHERE "spreadsheet_heads".isolation_state='active' AND "spreadsheet_heads".organization_id IS NOT NULL AND "spreadsheet_heads".team_id IS NOT NULL AND (target_key IS NULL OR "page_id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','spreadsheet_engine_migrate','sourceVariant','primary','targetTable','spreadsheet_heads','targetKey',r."page_id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('engine_version',r."engine_version",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'page_id',r."page_id",'snapshot_seq',r."snapshot_seq",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='spreadsheet_engine_migrate' AND target.source_variant='primary'
     AND target.target_table='spreadsheet_heads' AND target.target_key=r."page_id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."page_id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='comms_meta_verify_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "connected_by_user_id","id","isolation_state","last_verified_at","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","updated_at",(status = 'active' AND (last_verified_at IS NULL OR last_verified_at < now() - interval '15 minutes')) AS due FROM public."comms_meta_page_connections" WHERE "comms_meta_page_connections".isolation_state='active' AND "comms_meta_page_connections".organization_id IS NOT NULL AND "comms_meta_page_connections".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','comms_meta_verify_due','sourceVariant','primary','targetTable','comms_meta_page_connections','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('connected_by_user_id',r."connected_by_user_id",'id',r."id",'isolation_state',r."isolation_state",'last_verified_at',r."last_verified_at",'organization_id',r."organization_id",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='comms_meta_verify_due' AND target.source_variant='primary'
     AND target.target_table='comms_meta_page_connections' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='deepwater_watch_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "id","isolation_state","ledger_observed_at","organization_id","principal_user_id","product_slug","reconcile_after","reconcile_seq","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","updated_at",(product_slug = 'deep-water' AND status IN ('queued','drafting','running','needs_setup') AND reconcile_after <= now()) AS due FROM public."product_integration_runs" WHERE "product_integration_runs".isolation_state='active' AND "product_integration_runs".organization_id IS NOT NULL AND "product_integration_runs".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','deepwater_watch_due','sourceVariant','primary','targetTable','product_integration_runs','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('id',r."id",'isolation_state',r."isolation_state",'ledger_observed_at',r."ledger_observed_at",'organization_id',r."organization_id",'principal_user_id',r."principal_user_id",'product_slug',r."product_slug",'reconcile_after',r."reconcile_after",'reconcile_seq',r."reconcile_seq",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='deepwater_watch_due' AND target.source_variant='primary'
     AND target.target_table='product_integration_runs' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='deepwater_unconfirmed_reap' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","id","isolation_state","ledger_observed_at","organization_id","principal_user_id","product_slug","reconcile_seq","requested_at","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","updated_at",(product_slug = 'deep-water' AND status = 'queued' AND created_at < now() - interval '24 hours') AS due FROM public."product_integration_runs" WHERE "product_integration_runs".isolation_state='active' AND "product_integration_runs".organization_id IS NOT NULL AND "product_integration_runs".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','deepwater_unconfirmed_reap','sourceVariant','primary','targetTable','product_integration_runs','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('created_at',r."created_at",'id',r."id",'isolation_state',r."isolation_state",'ledger_observed_at',r."ledger_observed_at",'organization_id',r."organization_id",'principal_user_id',r."principal_user_id",'product_slug',r."product_slug",'reconcile_seq',r."reconcile_seq",'requested_at',r."requested_at",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='deepwater_unconfirmed_reap' AND target.source_variant='primary'
     AND target.target_table='product_integration_runs' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 50)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='deepcrm_tools_due' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "configured_by_user_id","enabled","id","isolation_state","organization_id","product_slug","source_authority_fence","source_authority_generation","source_authority_ref","team_id","updated_at",(product_slug = 'deep-crm' AND enabled) AS due FROM public."product_team_enablements" WHERE "product_team_enablements".isolation_state='active' AND "product_team_enablements".organization_id IS NOT NULL AND "product_team_enablements".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','deepcrm_tools_due','sourceVariant','primary','targetTable','product_team_enablements','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('configured_by_user_id',r."configured_by_user_id",'enabled',r."enabled",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'product_slug',r."product_slug",'source_authority_fence',r."source_authority_fence",'source_authority_generation',r."source_authority_generation",'source_authority_ref',r."source_authority_ref",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='deepcrm_tools_due' AND target.source_variant='primary'
     AND target.target_table='product_team_enablements' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='realtime_replay_prune' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","delivery_kind","expires_at","id","isolation_state","organization_id","replayable","team_id",(expires_at <= now()) AS due FROM public."realtime_events" WHERE "realtime_events".isolation_state='active' AND "realtime_events".organization_id IS NOT NULL AND "realtime_events".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','realtime_replay_prune','sourceVariant','primary','targetTable','realtime_events','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'delivery_kind',r."delivery_kind",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'replayable',r."replayable",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='realtime_replay_prune' AND target.source_variant='primary'
     AND target.target_table='realtime_events' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='agent_email_retention' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","delivery_state","direction","id","isolation_state","occurred_at","organization_id","s3_object_key","team_id",(direction = 'inbound' OR (direction = 'outbound' AND delivery_state = 'sending' AND occurred_at < now() - interval '10 minutes')) AS due FROM public."email_messages" WHERE "email_messages".isolation_state='active' AND "email_messages".organization_id IS NOT NULL AND "email_messages".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','agent_email_retention','sourceVariant','primary','targetTable','email_messages','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'delivery_state',r."delivery_state",'direction',r."direction",'id',r."id",'isolation_state',r."isolation_state",'occurred_at',r."occurred_at",'organization_id',r."organization_id",'s3_object_key',r."s3_object_key",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='agent_email_retention' AND target.source_variant='primary'
     AND target.target_table='email_messages' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='api_approval_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "action","agent_id","expires_at","id","isolation_state","organization_id","run_id","status","team_id","updated_at",((status = 'pending' AND expires_at <= now()) OR (status = 'expired' AND action IN ('tool.invoke','deepcrm.tool.continue') AND EXISTS (SELECT 1 FROM public.runs AS recovery WHERE recovery.id = approval_requests.run_id AND recovery.organization_id = approval_requests.organization_id AND recovery.team_id = approval_requests.team_id AND recovery.isolation_state = 'active' AND recovery.status = 'waiting_approval'))) AS due FROM public."approval_requests" WHERE "approval_requests".isolation_state='active' AND "approval_requests".organization_id IS NOT NULL AND "approval_requests".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','api_approval_expiry','sourceVariant','primary','targetTable','approval_requests','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('action',r."action",'agent_id',r."agent_id",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'run_id',r."run_id",'status',r."status",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='api_approval_expiry' AND target.source_variant='primary'
     AND target.target_table='approval_requests' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='api_agent_card_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "agent_id","expires_at","id","isolation_state","maintenance_metadata_captured","organization_id","run_id","status","team_id","temporary_login_grant_id","thread_id","updated_at","wait_run_id",(maintenance_metadata_captured AND temporary_login_grant_id IS NULL AND (status = 'open' AND expires_at <= now())) AS due FROM public."agent_cards" WHERE "agent_cards".isolation_state='active' AND "agent_cards".organization_id IS NOT NULL AND "agent_cards".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','api_agent_card_expiry','sourceVariant','primary','targetTable','agent_cards','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('agent_id',r."agent_id",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'maintenance_metadata_captured',r."maintenance_metadata_captured",'organization_id',r."organization_id",'run_id',r."run_id",'status',r."status",'team_id',r."team_id",'temporary_login_grant_id',r."temporary_login_grant_id",'thread_id',r."thread_id",'updated_at',r."updated_at",'wait_run_id',r."wait_run_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='api_agent_card_expiry' AND target.source_variant='primary'
     AND target.target_table='agent_cards' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='api_agent_card_expiry' AND input_variant='temporary_login' THEN
  RETURN QUERY WITH root AS (SELECT "agent_id","expires_at","id","isolation_state","maintenance_metadata_captured","organization_id","run_id","status","team_id","temporary_login_grant_id","thread_id","updated_at","wait_run_id",(maintenance_metadata_captured AND temporary_login_grant_id IS NOT NULL AND ((status = 'open' AND expires_at <= now()) OR (status = 'expired' AND EXISTS (SELECT 1 FROM public.runs AS recovery WHERE recovery.id = agent_cards.wait_run_id AND recovery.organization_id = agent_cards.organization_id AND recovery.team_id = agent_cards.team_id AND recovery.isolation_state = 'active' AND recovery.status = 'waiting_input')))) AS due FROM public."agent_cards" WHERE "agent_cards".isolation_state='active' AND "agent_cards".organization_id IS NOT NULL AND "agent_cards".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','api_agent_card_expiry','sourceVariant','temporary_login','targetTable','agent_cards','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('agent_id',r."agent_id",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'maintenance_metadata_captured',r."maintenance_metadata_captured",'organization_id',r."organization_id",'run_id',r."run_id",'status',r."status",'team_id',r."team_id",'temporary_login_grant_id',r."temporary_login_grant_id",'thread_id',r."thread_id",'updated_at',r."updated_at",'wait_run_id',r."wait_run_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='api_agent_card_expiry' AND target.source_variant='temporary_login'
     AND target.target_table='agent_cards' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='api_push_presence_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "heartbeat_sequence","id","isolation_state","last_seen_at","organization_id","team_id","updated_at",(last_seen_at < now() - interval '90 seconds') AS due FROM public."user_push_surface_presence" WHERE "user_push_surface_presence".isolation_state='active' AND "user_push_surface_presence".organization_id IS NOT NULL AND "user_push_surface_presence".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','api_push_presence_expiry','sourceVariant','primary','targetTable','user_push_surface_presence','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('heartbeat_sequence',r."heartbeat_sequence",'id',r."id",'isolation_state',r."isolation_state",'last_seen_at',r."last_seen_at",'organization_id',r."organization_id",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='api_push_presence_expiry' AND target.source_variant='primary'
     AND target.target_table='user_push_surface_presence' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='api_local_inference_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "deadline_at","dispatch_fence","host_epoch","id","isolation_state","organization_id","state","team_id","updated_at",(state IN ('queued','leased','accepted') AND deadline_at <= now()) AS due FROM public."local_inference_attempts" WHERE "local_inference_attempts".isolation_state='active' AND "local_inference_attempts".organization_id IS NOT NULL AND "local_inference_attempts".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','api_local_inference_expiry','sourceVariant','primary','targetTable','local_inference_attempts','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('deadline_at',r."deadline_at",'dispatch_fence',r."dispatch_fence",'host_epoch',r."host_epoch",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'state',r."state",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='api_local_inference_expiry' AND target.source_variant='primary'
     AND target.target_table='local_inference_attempts' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='api_local_inference_expiry' AND input_variant='terminal_attempt' THEN
  RETURN QUERY WITH root AS (SELECT "dispatch_fence","host_epoch","id","isolation_state","organization_id","state","team_id","terminal_at","updated_at",(state IN ('completed','failed','cancelled','expired') AND terminal_at <= now() - interval '1 hour') AS due FROM public."local_inference_attempts" WHERE "local_inference_attempts".isolation_state='active' AND "local_inference_attempts".organization_id IS NOT NULL AND "local_inference_attempts".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','api_local_inference_expiry','sourceVariant','terminal_attempt','targetTable','local_inference_attempts','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('dispatch_fence',r."dispatch_fence",'host_epoch',r."host_epoch",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'state',r."state",'team_id',r."team_id",'terminal_at',r."terminal_at",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='api_local_inference_expiry' AND target.source_variant='terminal_attempt'
     AND target.target_table='local_inference_attempts' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='api_local_inference_expiry' AND input_variant='acknowledged_frame' THEN
  RETURN QUERY WITH root AS (SELECT "acknowledged_at","attempt_id","created_at","dispatch_fence","id","isolation_state","organization_id","sequence","team_id",(acknowledged_at <= now() - interval '1 hour') AS due FROM public."local_inference_frames" WHERE "local_inference_frames".isolation_state='active' AND "local_inference_frames".organization_id IS NOT NULL AND "local_inference_frames".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','api_local_inference_expiry','sourceVariant','acknowledged_frame','targetTable','local_inference_frames','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('acknowledged_at',r."acknowledged_at",'attempt_id',r."attempt_id",'created_at',r."created_at",'dispatch_fence',r."dispatch_fence",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'sequence',r."sequence",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='api_local_inference_expiry' AND target.source_variant='acknowledged_frame'
     AND target.target_table='local_inference_frames' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='reconcile_protected_grants' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "agent_kind","deleted_at","id","isolation_state","organization_id","system_managed","team_id","updated_at",(deleted_at IS NULL) AS due FROM public."agents" WHERE "agents".isolation_state='active' AND "agents".organization_id IS NOT NULL AND "agents".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','reconcile_protected_grants','sourceVariant','primary','targetTable','agents','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('agent_kind',r."agent_kind",'deleted_at',r."deleted_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'system_managed',r."system_managed",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='reconcile_protected_grants' AND target.source_variant='primary'
     AND target.target_table='agents' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='reconcile_pa_grants' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "agent_kind","deleted_at","id","isolation_state","organization_id","system_managed","team_id","updated_at",(system_managed AND deleted_at IS NULL) AS due FROM public."agents" WHERE "agents".isolation_state='active' AND "agents".organization_id IS NOT NULL AND "agents".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','reconcile_pa_grants','sourceVariant','primary','targetTable','agents','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('agent_kind',r."agent_kind",'deleted_at',r."deleted_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'system_managed',r."system_managed",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='reconcile_pa_grants' AND target.source_variant='primary'
     AND target.target_table='agents' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='reconcile_contacts' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","id","isolation_state","judged_at","last_seen_at","organization_id","provider","source_authority_fence","source_authority_ref","team_id",(true) AS due FROM public."comms_contact_identities" WHERE "comms_contact_identities".isolation_state='active' AND "comms_contact_identities".organization_id IS NOT NULL AND "comms_contact_identities".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','reconcile_contacts','sourceVariant','primary','targetTable','comms_contact_identities','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','configured_human','sourceAuthorityRef',r.source_authority_ref,'sourceAuthorityFence',r.source_authority_fence,'metadata',(jsonb_build_object('created_at',r."created_at",'id',r."id",'isolation_state',r."isolation_state",'judged_at',r."judged_at",'last_seen_at',r."last_seen_at",'organization_id',r."organization_id",'provider',r."provider",'source_authority_fence',r."source_authority_fence",'source_authority_ref',r."source_authority_ref",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='reconcile_contacts' AND target.source_variant='primary'
     AND target.target_table='comms_contact_identities' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND r.source_authority_ref IS NOT NULL AND r.source_authority_fence IS NOT NULL AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=r.source_authority_ref AND security.source_authority_active(g.id,r.source_authority_fence,r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text)) AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='import_staging_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "expires_at","id","isolation_state","lease_until","organization_id","staging_present","state","team_id","updated_at",(staging_present AND expires_at <= now() AND (lease_until IS NULL OR lease_until <= now())) AS due FROM public."comms_customer_import_batches" WHERE "comms_customer_import_batches".isolation_state='active' AND "comms_customer_import_batches".organization_id IS NOT NULL AND "comms_customer_import_batches".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','import_staging_expiry','sourceVariant','primary','targetTable','comms_customer_import_batches','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'lease_until',r."lease_until",'organization_id',r."organization_id",'staging_present',r."staging_present",'state',r."state",'team_id',r."team_id",'updated_at',r."updated_at"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='import_staging_expiry' AND target.source_variant='primary'
     AND target.target_table='comms_customer_import_batches' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='model_subscription_vault_erasure' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "attempts","created_at","credential_id","deleted_at","id","isolation_state","last_erased_at","mint_reservation_id","next_erasure_at","organization_id","retirement_captured","subscription_id","team_id","updated_at","user_id","vault_secret_name",(retirement_captured AND deleted_at IS NULL AND (mint_reservation_id IS NULL OR security.subscription_mint_erasure_due(credential_id,mint_reservation_id)) AND (next_erasure_at IS NULL OR next_erasure_at <= clock_timestamp())) AS due FROM public."model_subscription_vault_tombstones" WHERE "model_subscription_vault_tombstones".isolation_state='active' AND "model_subscription_vault_tombstones".organization_id IS NOT NULL AND "model_subscription_vault_tombstones".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','model_subscription_vault_erasure','sourceVariant','primary','targetTable','model_subscription_vault_tombstones','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('attempts',r."attempts",'created_at',r."created_at",'credential_id',r."credential_id",'deleted_at',r."deleted_at",'id',r."id",'isolation_state',r."isolation_state",'last_erased_at',r."last_erased_at",'mint_reservation_id',r."mint_reservation_id",'next_erasure_at',r."next_erasure_at",'organization_id',r."organization_id",'retirement_captured',r."retirement_captured",'subscription_id',r."subscription_id",'team_id',r."team_id",'updated_at',r."updated_at",'user_id',r."user_id",'vault_secret_name',r."vault_secret_name"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='model_subscription_vault_erasure' AND target.source_variant='primary'
     AND target.target_table='model_subscription_vault_tombstones' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 RAISE EXCEPTION 'Uncompiled sweep selector' USING ERRCODE='42501';
END $candidates$;
CREATE OR REPLACE FUNCTION security.dispatch_candidate_current(kind text,variant text,target_key text)
 RETURNS jsonb LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $current$
 SELECT candidate FROM security.dispatch_candidate_rows(kind,variant,target_key,false) candidate LIMIT 1
$current$;
GRANT SELECT("browserbase_context_id","connection_id","id","isolation_state","organization_id","status","team_id","tombstoned_at","updated_at") ON public."agent_browsers" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_browsers" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_browsers".isolation_state='active' AND "agent_browsers".organization_id IS NOT NULL AND "agent_browsers".team_id IS NOT NULL);
GRANT SELECT("agent_id","expires_at","id","isolation_state","maintenance_metadata_captured","organization_id","run_id","status","team_id","temporary_login_grant_id","thread_id","updated_at","wait_run_id") ON public."agent_cards" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_cards" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_cards".isolation_state='active' AND "agent_cards".organization_id IS NOT NULL AND "agent_cards".team_id IS NOT NULL);
GRANT SELECT("delivered_at","id","isolation_state","organization_id","parent_run_id","source_authority_fence","source_authority_ref","status","team_id","updated_at") ON public."agent_delegations" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_delegations" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_delegations".isolation_state='active' AND "agent_delegations".organization_id IS NOT NULL AND "agent_delegations".team_id IS NOT NULL);
GRANT SELECT("attempts","claimed_at","delivered_at","id","isolation_state","organization_id","source_authority_fence","source_authority_ref","status","team_id","to_agent_id","updated_at","visible_at") ON public."agent_mailbox_messages" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_mailbox_messages" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_mailbox_messages".isolation_state='active' AND "agent_mailbox_messages".organization_id IS NOT NULL AND "agent_mailbox_messages".team_id IS NOT NULL);
GRANT SELECT("created_by_run_id","due_at","id","isolation_state","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id") ON public."agent_reminders" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_reminders" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_reminders".isolation_state='active' AND "agent_reminders".organization_id IS NOT NULL AND "agent_reminders".team_id IS NOT NULL);
GRANT SELECT("awaiting_answer_at","executor_id","id","isolation_state","last_wake_at","organization_id","policy_id","source_authority_fence","source_authority_generation","source_authority_ref","started_by_user_id","status","team_id","updated_at","wake_count") ON public."agent_ticket_work" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_ticket_work" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_ticket_work".isolation_state='active' AND "agent_ticket_work".organization_id IS NOT NULL AND "agent_ticket_work".team_id IS NOT NULL);
GRANT SELECT("created_at","id","isolation_state","next_retry_at","organization_id","retry_count","source_authority_fence","source_authority_ref","status","team_id","trigger_id") ON public."agent_trigger_deliveries" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_trigger_deliveries" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_trigger_deliveries".isolation_state='active' AND "agent_trigger_deliveries".organization_id IS NOT NULL AND "agent_trigger_deliveries".team_id IS NOT NULL);
GRANT SELECT("enabled","health_revision","id","isolation_state","next_run_at","organization_id","scheduler_claimed_at","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","type","updated_at") ON public."agent_triggers" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agent_triggers" FOR SELECT TO nessie_dispatch_broker_owner USING("agent_triggers".isolation_state='active' AND "agent_triggers".organization_id IS NOT NULL AND "agent_triggers".team_id IS NOT NULL);
GRANT SELECT("agent_kind","deleted_at","id","isolation_state","organization_id","system_managed","team_id","updated_at") ON public."agents" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."agents" FOR SELECT TO nessie_dispatch_broker_owner USING("agents".isolation_state='active' AND "agents".organization_id IS NOT NULL AND "agents".team_id IS NOT NULL);
GRANT SELECT("action","agent_id","expires_at","id","isolation_state","organization_id","run_id","status","team_id","updated_at") ON public."approval_requests" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."approval_requests" FOR SELECT TO nessie_dispatch_broker_owner USING("approval_requests".isolation_state='active' AND "approval_requests".organization_id IS NOT NULL AND "approval_requests".team_id IS NOT NULL);
GRANT SELECT("claimed_at","created_by_user_id","health_revision","health_state","id","isolation_state","next_run_at","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","team_id","updated_at","webhook_expires_at") ON public."board_sources" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."board_sources" FOR SELECT TO nessie_dispatch_broker_owner USING("board_sources".isolation_state='active' AND "board_sources".organization_id IS NOT NULL AND "board_sources".team_id IS NOT NULL);
GRANT SELECT("expires_at","id","isolation_state","organization_id","session_id","status","team_id","updated_at") ON public."browser_personal_access_grants" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."browser_personal_access_grants" FOR SELECT TO nessie_dispatch_broker_owner USING("browser_personal_access_grants".isolation_state='active' AND "browser_personal_access_grants".organization_id IS NOT NULL AND "browser_personal_access_grants".team_id IS NOT NULL);
GRANT SELECT("created_at","id","isolation_state","organization_id","run_id","team_id") ON public."budget_reservations" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."budget_reservations" FOR SELECT TO nessie_dispatch_broker_owner USING("budget_reservations".isolation_state='active' AND "budget_reservations".organization_id IS NOT NULL AND "budget_reservations".team_id IS NOT NULL);
GRANT SELECT("channel_id","id","isolation_state","organization_id","revision","started_at","status","team_id") ON public."calls" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."calls" FOR SELECT TO nessie_dispatch_broker_owner USING("calls".isolation_state='active' AND "calls".organization_id IS NOT NULL AND "calls".team_id IS NOT NULL);
GRANT SELECT("agent_browser_id","browserbase_session_id","connection_id","control_claimed_at","controlled_by_user_id","expires_at","id","isolation_state","organization_id","run_id","status","team_id","updated_at") ON public."cloud_browser_sessions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."cloud_browser_sessions" FOR SELECT TO nessie_dispatch_broker_owner USING("cloud_browser_sessions".isolation_state='active' AND "cloud_browser_sessions".organization_id IS NOT NULL AND "cloud_browser_sessions".team_id IS NOT NULL);
GRANT SELECT("id","initial_sync_completed_at","isolation_state","last_successful_sync_at","organization_id","owner_user_id","provider","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","updated_at") ON public."comms_connections" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."comms_connections" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_connections".isolation_state='active' AND "comms_connections".organization_id IS NOT NULL AND "comms_connections".team_id IS NOT NULL);
GRANT SELECT("created_at","id","isolation_state","judged_at","last_seen_at","organization_id","provider","source_authority_fence","source_authority_ref","team_id") ON public."comms_contact_identities" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."comms_contact_identities" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_contact_identities".isolation_state='active' AND "comms_contact_identities".organization_id IS NOT NULL AND "comms_contact_identities".team_id IS NOT NULL);
GRANT SELECT("expires_at","id","isolation_state","lease_until","organization_id","staging_present","state","team_id","updated_at") ON public."comms_customer_import_batches" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."comms_customer_import_batches" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_customer_import_batches".isolation_state='active' AND "comms_customer_import_batches".organization_id IS NOT NULL AND "comms_customer_import_batches".team_id IS NOT NULL);
GRANT SELECT("health_revision","id","isolation_state","last_sync_attempt_at","monitor_user_id","organization_id","provider","source_authority_fence","source_authority_generation","source_authority_ref","status","sync_lease_until","team_id","updated_at") ON public."comms_endpoints" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."comms_endpoints" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_endpoints".isolation_state='active' AND "comms_endpoints".organization_id IS NOT NULL AND "comms_endpoints".team_id IS NOT NULL);
GRANT SELECT("client_request_id","conversation_id","created_at","delivery_state","dispatched_at","id","isolation_state","kind","organization_id","send_action_id","stream_id","team_id") ON public."comms_messages" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."comms_messages" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_messages".isolation_state='active' AND "comms_messages".organization_id IS NOT NULL AND "comms_messages".team_id IS NOT NULL);
GRANT SELECT("connected_by_user_id","id","isolation_state","last_verified_at","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","updated_at") ON public."comms_meta_page_connections" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."comms_meta_page_connections" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_meta_page_connections".isolation_state='active' AND "comms_meta_page_connections".organization_id IS NOT NULL AND "comms_meta_page_connections".team_id IS NOT NULL);
GRANT SELECT("connection_id","expires_at","id","isolation_state","organization_id","provider","source_authority_fence","source_authority_ref","status","team_id","updated_at") ON public."comms_subscriptions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."comms_subscriptions" FOR SELECT TO nessie_dispatch_broker_owner USING("comms_subscriptions".isolation_state='active' AND "comms_subscriptions".organization_id IS NOT NULL AND "comms_subscriptions".team_id IS NOT NULL);
GRANT SELECT("archived_at","authority_user_id","claimed_at","id","isolation_state","kind","next_run_at","organization_id","refresh_mode","source_authority_fence","source_authority_generation","source_authority_ref","team_id","updated_at") ON public."dashboard_data_sources" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."dashboard_data_sources" FOR SELECT TO nessie_dispatch_broker_owner USING("dashboard_data_sources".isolation_state='active' AND "dashboard_data_sources".organization_id IS NOT NULL AND "dashboard_data_sources".team_id IS NOT NULL);
GRANT SELECT("created_at","delivery_state","direction","id","isolation_state","occurred_at","organization_id","s3_object_key","team_id") ON public."email_messages" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."email_messages" FOR SELECT TO nessie_dispatch_broker_owner USING("email_messages".isolation_state='active' AND "email_messages".organization_id IS NOT NULL AND "email_messages".team_id IS NOT NULL);
GRANT SELECT("acknowledged_at","expires_at","id","instance_id","isolation_state","organization_id","runner_id","status","team_id") ON public."execution_leases" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."execution_leases" FOR SELECT TO nessie_dispatch_broker_owner USING("execution_leases".isolation_state='active' AND "execution_leases".organization_id IS NOT NULL AND "execution_leases".team_id IS NOT NULL);
GRANT SELECT("absolute_expires_at","actor_user_id","agent_id","ended_at","executor_id","id","idle_expires_at","isolation_state","last_used_at","organization_id","team_id") ON public."executor_conversation_leases" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."executor_conversation_leases" FOR SELECT TO nessie_dispatch_broker_owner USING("executor_conversation_leases".isolation_state='active' AND "executor_conversation_leases".organization_id IS NOT NULL AND "executor_conversation_leases".team_id IS NOT NULL);
GRANT SELECT("author_user_id","confirmed_at","id","isolation_state","organization_id","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","trigger_id","updated_at") ON public."executor_standing_policies" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."executor_standing_policies" FOR SELECT TO nessie_dispatch_broker_owner USING("executor_standing_policies".isolation_state='active' AND "executor_standing_policies".organization_id IS NOT NULL AND "executor_standing_policies".team_id IS NOT NULL);
GRANT SELECT("active_connection_epoch","authorization_revision","id","isolation_state","last_seen_at","organization_id","removed_at","status","team_id","updated_at") ON public."executors" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."executors" FOR SELECT TO nessie_dispatch_broker_owner USING("executors".isolation_state='active' AND "executors".organization_id IS NOT NULL AND "executors".team_id IS NOT NULL);
GRANT SELECT("claimed_at","id","isolation_state","organization_id","owner_user_id","revision","send_after","source_authority_fence","source_authority_generation","source_authority_ref","state","team_id") ON public."gmail_draft_actions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."gmail_draft_actions" FOR SELECT TO nessie_dispatch_broker_owner USING("gmail_draft_actions".isolation_state='active' AND "gmail_draft_actions".organization_id IS NOT NULL AND "gmail_draft_actions".team_id IS NOT NULL);
GRANT SELECT("deadline_at","dispatch_fence","host_epoch","id","isolation_state","organization_id","state","team_id","terminal_at","updated_at") ON public."local_inference_attempts" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."local_inference_attempts" FOR SELECT TO nessie_dispatch_broker_owner USING("local_inference_attempts".isolation_state='active' AND "local_inference_attempts".organization_id IS NOT NULL AND "local_inference_attempts".team_id IS NOT NULL);
GRANT SELECT("acknowledged_at","attempt_id","created_at","dispatch_fence","id","isolation_state","organization_id","sequence","team_id") ON public."local_inference_frames" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."local_inference_frames" FOR SELECT TO nessie_dispatch_broker_owner USING("local_inference_frames".isolation_state='active' AND "local_inference_frames".organization_id IS NOT NULL AND "local_inference_frames".team_id IS NOT NULL);
GRANT SELECT("claimed_at","id","isolation_state","organization_id","owner_user_id","source_authority_fence","source_authority_generation","source_authority_ref","state","team_id","updated_at") ON public."mailbox_send_actions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."mailbox_send_actions" FOR SELECT TO nessie_dispatch_broker_owner USING("mailbox_send_actions".isolation_state='active' AND "mailbox_send_actions".organization_id IS NOT NULL AND "mailbox_send_actions".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","message_id","organization_id","status","team_id","updated_at") ON public."message_embeddings" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."message_embeddings" FOR SELECT TO nessie_dispatch_broker_owner USING("message_embeddings".isolation_state='active' AND "message_embeddings".organization_id IS NOT NULL AND "message_embeddings".team_id IS NOT NULL);
GRANT SELECT("created_at","deleted_at","edited_at","id","isolation_state","organization_id","role","team_id","thread_id") ON public."messages" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."messages" FOR SELECT TO nessie_dispatch_broker_owner USING("messages".isolation_state='active' AND "messages".organization_id IS NOT NULL AND "messages".team_id IS NOT NULL);
GRANT SELECT("attempts","created_at","credential_id","deleted_at","id","isolation_state","last_erased_at","mint_reservation_id","next_erasure_at","organization_id","retirement_captured","subscription_id","team_id","updated_at","user_id","vault_secret_name") ON public."model_subscription_vault_tombstones" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."model_subscription_vault_tombstones" FOR SELECT TO nessie_dispatch_broker_owner USING("model_subscription_vault_tombstones".isolation_state='active' AND "model_subscription_vault_tombstones".organization_id IS NOT NULL AND "model_subscription_vault_tombstones".team_id IS NOT NULL);
GRANT SELECT("created_at","id","isolation_state","ledger_observed_at","organization_id","principal_user_id","product_slug","reconcile_after","reconcile_seq","requested_at","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id","updated_at") ON public."product_integration_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."product_integration_runs" FOR SELECT TO nessie_dispatch_broker_owner USING("product_integration_runs".isolation_state='active' AND "product_integration_runs".organization_id IS NOT NULL AND "product_integration_runs".team_id IS NOT NULL);
GRANT SELECT("configured_by_user_id","enabled","id","isolation_state","organization_id","product_slug","source_authority_fence","source_authority_generation","source_authority_ref","team_id","updated_at") ON public."product_team_enablements" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."product_team_enablements" FOR SELECT TO nessie_dispatch_broker_owner USING("product_team_enablements".isolation_state='active' AND "product_team_enablements".organization_id IS NOT NULL AND "product_team_enablements".team_id IS NOT NULL);
GRANT SELECT("channel_root","deleted_at","id","isolation_state","organization_id","team_id") ON public."projects" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."projects" FOR SELECT TO nessie_dispatch_broker_owner USING("projects".isolation_state='active' AND "projects".organization_id IS NOT NULL AND "projects".team_id IS NOT NULL);
GRANT SELECT("claimed_at","id","isolation_state","organization_id","state","team_id") ON public."push_send_claims" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."push_send_claims" FOR SELECT TO nessie_dispatch_broker_owner USING("push_send_claims".isolation_state='active' AND "push_send_claims".organization_id IS NOT NULL AND "push_send_claims".team_id IS NOT NULL);
GRANT SELECT("attempt","authorizer_user_id","enqueued_at","id","isolation_state","locked_until","max_attempts","organization_id","source_authority_fence","source_authority_kind","source_authority_ref","status","team_id","topic") ON public."queue_jobs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."queue_jobs" FOR SELECT TO nessie_dispatch_broker_owner USING("queue_jobs".isolation_state='active' AND "queue_jobs".organization_id IS NOT NULL AND "queue_jobs".team_id IS NOT NULL);
GRANT SELECT("created_at","delivery_kind","expires_at","id","isolation_state","organization_id","replayable","team_id") ON public."realtime_events" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."realtime_events" FOR SELECT TO nessie_dispatch_broker_owner USING("realtime_events".isolation_state='active' AND "realtime_events".organization_id IS NOT NULL AND "realtime_events".team_id IS NOT NULL);
GRANT SELECT("claim_token","id","isolation_state","organization_id","run_id","status","team_id","thread_id","updated_at") ON public."run_document_sessions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."run_document_sessions" FOR SELECT TO nessie_dispatch_broker_owner USING("run_document_sessions".isolation_state='active' AND "run_document_sessions".organization_id IS NOT NULL AND "run_document_sessions".team_id IS NOT NULL);
GRANT SELECT("agent_id","created_at","isolation_state","organization_id","seq","source_authority_fence","source_authority_ref","team_id","thread_id") ON public."run_thread_pending_messages" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."run_thread_pending_messages" FOR SELECT TO nessie_dispatch_broker_owner USING("run_thread_pending_messages".isolation_state='active' AND "run_thread_pending_messages".organization_id IS NOT NULL AND "run_thread_pending_messages".team_id IS NOT NULL);
GRANT SELECT("executor_heartbeat_at","executor_token","id","isolation_state","organization_id","status","team_id") ON public."runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."runs" FOR SELECT TO nessie_dispatch_broker_owner USING("runs".isolation_state='active' AND "runs".organization_id IS NOT NULL AND "runs".team_id IS NOT NULL);
GRANT SELECT("batches_since_snapshot","engine_version","head_seq","hot_snapshot_seq","isolation_state","last_op_at","organization_id","page_id","snapshot_seq","team_id","updated_at") ON public."spreadsheet_heads" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."spreadsheet_heads" FOR SELECT TO nessie_dispatch_broker_owner USING("spreadsheet_heads".isolation_state='active' AND "spreadsheet_heads".organization_id IS NOT NULL AND "spreadsheet_heads".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","status","task_id","team_id","updated_at") ON public."task_embeddings" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."task_embeddings" FOR SELECT TO nessie_dispatch_broker_owner USING("task_embeddings".isolation_state='active' AND "task_embeddings".organization_id IS NOT NULL AND "task_embeddings".team_id IS NOT NULL);
GRANT SELECT("current_item_id","delivery_status","id","isolation_state","next_attempt_at","organization_id","owner_user_id","revision","source_authority_fence","source_authority_generation","source_authority_ref","status","team_id") ON public."task_sets" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."task_sets" FOR SELECT TO nessie_dispatch_broker_owner USING("task_sets".isolation_state='active' AND "task_sets".organization_id IS NOT NULL AND "task_sets".team_id IS NOT NULL);
GRANT SELECT("created_at","id","isolation_state","organization_id","project_id","team_id","updated_at") ON public."tasks" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."tasks" FOR SELECT TO nessie_dispatch_broker_owner USING("tasks".isolation_state='active' AND "tasks".organization_id IS NOT NULL AND "tasks".team_id IS NOT NULL);
GRANT SELECT("heartbeat_sequence","id","isolation_state","last_seen_at","organization_id","team_id","updated_at") ON public."user_push_surface_presence" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."user_push_surface_presence" FOR SELECT TO nessie_dispatch_broker_owner USING("user_push_surface_presence".isolation_state='active' AND "user_push_surface_presence".organization_id IS NOT NULL AND "user_push_surface_presence".team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","status","team_id") ON public."workflow_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."workflow_runs" FOR SELECT TO nessie_dispatch_broker_owner USING("workflow_runs".isolation_state='active' AND "workflow_runs".organization_id IS NOT NULL AND "workflow_runs".team_id IS NOT NULL);
GRANT SELECT("deadline_at","id","isolation_state","lease_expires_at","organization_id","status","team_id","updated_at","workflow_run_id") ON public."workflow_step_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."workflow_step_runs" FOR SELECT TO nessie_dispatch_broker_owner USING("workflow_step_runs".isolation_state='active' AND "workflow_step_runs".organization_id IS NOT NULL AND "workflow_step_runs".team_id IS NOT NULL);
CREATE OR REPLACE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE kind WHEN 'active_call_expiry' THEN ARRAY['primary']::text[] WHEN 'agent_delegation_reconcile' THEN ARRAY['primary']::text[] WHEN 'agent_email_retention' THEN ARRAY['primary']::text[] WHEN 'agent_reminder_due' THEN ARRAY['primary']::text[] WHEN 'api_agent_card_expiry' THEN ARRAY['primary','temporary_login']::text[] WHEN 'api_approval_expiry' THEN ARRAY['primary']::text[] WHEN 'api_local_inference_expiry' THEN ARRAY['primary','terminal_attempt','acknowledged_frame']::text[] WHEN 'api_push_presence_expiry' THEN ARRAY['primary']::text[] WHEN 'board_source_due' THEN ARRAY['primary']::text[] WHEN 'board_webhook_renew_due' THEN ARRAY['primary']::text[] WHEN 'browser_control_expiry' THEN ARRAY['primary']::text[] WHEN 'budget_reservation_settle' THEN ARRAY['primary']::text[] WHEN 'cloud_browser_expiry' THEN ARRAY['browser_session','browser_personal_grant']::text[] WHEN 'comms_endpoint_due' THEN ARRAY['primary']::text[] WHEN 'comms_incremental_due' THEN ARRAY['primary']::text[] WHEN 'comms_meta_verify_due' THEN ARRAY['primary']::text[] WHEN 'comms_subscription_renew' THEN ARRAY['primary']::text[] WHEN 'dashboard_source_due' THEN ARRAY['primary']::text[] WHEN 'dead_queue_job_expire' THEN ARRAY['primary']::text[] WHEN 'deepcrm_tools_due' THEN ARRAY['primary']::text[] WHEN 'deepwater_unconfirmed_reap' THEN ARRAY['primary']::text[] WHEN 'deepwater_watch_due' THEN ARRAY['primary']::text[] WHEN 'deleted_agent_browser_reconcile' THEN ARRAY['primary']::text[] WHEN 'deleted_message_embedding' THEN ARRAY['primary']::text[] WHEN 'deleted_task_embedding' THEN ARRAY['primary']::text[] WHEN 'document_session_reap' THEN ARRAY['primary']::text[] WHEN 'execution_lease_expire' THEN ARRAY['primary']::text[] WHEN 'execution_lease_renew' THEN ARRAY['primary']::text[] WHEN 'executor_conversation_lease' THEN ARRAY['primary']::text[] WHEN 'executor_status_expiry' THEN ARRAY['primary']::text[] WHEN 'failed_trigger_delivery' THEN ARRAY['primary']::text[] WHEN 'gmail_send_due' THEN ARRAY['gmail_action','mailbox_send_action']::text[] WHEN 'import_staging_expiry' THEN ARRAY['primary']::text[] WHEN 'mailbox_dispatch' THEN ARRAY['primary']::text[] WHEN 'mailbox_lease_reclaim' THEN ARRAY['primary']::text[] WHEN 'model_subscription_vault_erasure' THEN ARRAY['primary']::text[] WHEN 'pending_message_embedding' THEN ARRAY['primary']::text[] WHEN 'pending_task_embedding' THEN ARRAY['primary']::text[] WHEN 'pending_thread_batch' THEN ARRAY['primary']::text[] WHEN 'push_claim_expiry' THEN ARRAY['primary']::text[] WHEN 'realtime_replay_prune' THEN ARRAY['primary']::text[] WHEN 'reconcile_contacts' THEN ARRAY['primary']::text[] WHEN 'reconcile_pa_grants' THEN ARRAY['primary']::text[] WHEN 'reconcile_protected_grants' THEN ARRAY['primary']::text[] WHEN 'scheduled_trigger_due' THEN ARRAY['primary']::text[] WHEN 'spreadsheet_engine_migrate' THEN ARRAY['primary']::text[] WHEN 'spreadsheet_idle_compact' THEN ARRAY['primary']::text[] WHEN 'spreadsheet_journal_prune' THEN ARRAY['primary']::text[] WHEN 'stale_comms_reply' THEN ARRAY['primary']::text[] WHEN 'task_set_due' THEN ARRAY['primary']::text[] WHEN 'ticket_work_reconcile' THEN ARRAY['ticket_work','ticket_policy','ticket_dead_job']::text[] WHEN 'workflow_step_reap' THEN ARRAY['primary']::text[] ELSE NULL END $variants$;
CREATE OR REPLACE FUNCTION security.dispatch_read_vault_tombstone_erasure(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $read$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_read_vault_tombstone_erasure','model_subscription_vault_erasure'); handle text;
BEGIN
 IF NOT security.retire_subscription_mint_for_original_erasure() THEN RETURN 'null'::jsonb; END IF;
 SELECT t.vault_secret_name INTO handle FROM public.model_subscription_vault_tombstones t
  JOIN security.subscription_credential_origins o ON o.credential_id=t.credential_id AND o.subscription_id=t.subscription_id
   AND o.user_id=t.user_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
   AND o.vault_secret_name=t.vault_secret_name
  WHERE t.id=receipt.target_key::uuid AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id
   AND t.isolation_state='active' AND t.retirement_captured AND t.deleted_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
    AND (c.id=t.credential_id OR c.vault_secret_name=t.vault_secret_name));
 IF handle IS NULL THEN RETURN 'null'::jsonb; END IF;
 UPDATE security.sweep_claim_receipts SET vault_erasure_handle_digest=encode(public.digest(handle,'sha256'),'hex'),
  vault_erasure_read_at=statement_timestamp() WHERE id=receipt.id;
 IF (security.dispatch_maintenance_receipt()).id IS NULL THEN
  RAISE EXCEPTION 'Original erasure lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('vaultSecretName',handle);
END $read$;
-- Success records this exact attempt, never settlement of an external writer.
CREATE OR REPLACE FUNCTION security.dispatch_complete_vault_tombstone_erasure(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $complete$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_complete_vault_tombstone_erasure','model_subscription_vault_erasure',true);
 completed boolean; stamp timestamp(3):=clock_timestamp();
BEGIN
 IF receipt.vault_erasure_read_at IS NULL OR receipt.vault_erasure_handle_digest IS NULL THEN
  RAISE EXCEPTION 'Original erasure read receipt required' USING ERRCODE='42501'; END IF;
 UPDATE public.model_subscription_vault_tombstones t SET deleted_at=NULL,attempts=attempts+1,
  last_erased_at=CASE WHEN input->>'outcome'='deleted' THEN stamp ELSE last_erased_at END,
  next_erasure_at=stamp+interval '10 minutes',
  last_error=CASE WHEN input->>'outcome'='deferred' THEN 'Vault erasure deferred' ELSE NULL END,updated_at=stamp
  WHERE t.id=receipt.target_key::uuid AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id
   AND t.isolation_state='active' AND t.retirement_captured AND t.deleted_at IS NULL
   AND encode(public.digest(t.vault_secret_name,'sha256'),'hex')=receipt.vault_erasure_handle_digest
   AND EXISTS(SELECT 1 FROM security.subscription_credential_origins o WHERE o.credential_id=t.credential_id
    AND o.subscription_id=t.subscription_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
    AND o.user_id=t.user_id AND o.vault_secret_name=t.vault_secret_name AND o.reservation_state='retired')
   AND NOT EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
    AND (c.id=t.credential_id OR c.vault_secret_name=t.vault_secret_name));
 completed:=FOUND AND input->>'outcome'='deleted'; PERFORM security.dispatch_maintenance_finish();
 RETURN jsonb_build_object('completed',completed);
END $complete$;

CREATE OR REPLACE FUNCTION security.dispatch_maintenance_write_permitted(
 target_table text,verb text,old_row jsonb,new_row jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE control jsonb:=security.current_control(); receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt();
 root jsonb;
BEGIN
 IF receipt.id IS NULL OR old_row->>'isolation_state'<>'active'
  OR old_row->>'organization_id' IS DISTINCT FROM receipt.organization_id::text
  OR old_row->>'team_id' IS DISTINCT FROM receipt.team_id::text THEN RETURN false; END IF;
 SELECT metadata INTO root FROM security.sweep_target_refs WHERE id=receipt.target_id;
 IF control->>'operation'='dispatch_reduce_approval_expiry' AND receipt.kind='api_approval_expiry' AND target_table='approval_requests' AND verb='update' AND (old_row->>'id'=receipt.target_key AND old_row->>'status'='pending' AND (old_row->>'expires_at')::timestamp<=statement_timestamp() AND new_row->>'status'='expired' AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_approval_expiry' AND receipt.kind='api_approval_expiry' AND target_table='runs' AND verb='update' AND (old_row->>'id'=root->>'run_id' AND root->>'action' IN ('tool.invoke','deepcrm.tool.continue') AND old_row->>'status'='waiting_approval' AND new_row->>'status'='failed' AND (new_row->>'finished_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','finished_at']::text[]=new_row-ARRAY['status','finished_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_approval_expiry' AND receipt.kind='api_approval_expiry' AND target_table='tasks' AND verb='update' AND (old_row->>'run_id'=root->>'run_id' AND root->>'action' IN ('tool.invoke','deepcrm.tool.continue') AND new_row->>'status'='failed' AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_approval_expiry' AND receipt.kind='api_approval_expiry' AND target_table='agents' AND verb='update' AND (old_row->>'id'=root->>'agent_id' AND old_row->>'status'='waiting_approval' AND new_row->>'status'='idle' AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_agent_card_expiry' AND receipt.kind='api_agent_card_expiry' AND target_table='agent_cards' AND verb='update' AND (old_row->>'id'=receipt.target_key AND old_row->>'maintenance_metadata_captured'='true' AND old_row->>'status'='open' AND (old_row->>'expires_at')::timestamp<=statement_timestamp() AND new_row->>'status'='expired' AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','updated_at']::text[]=new_row-ARRAY['status','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_agent_card_expiry' AND receipt.kind='api_agent_card_expiry' AND target_table='runs' AND verb='update' AND (receipt.source_variant='temporary_login' AND old_row->>'id'=root->>'wait_run_id' AND root->>'wait_run_id'=root->>'run_id' AND old_row->>'status'='waiting_input' AND new_row->>'status'='cancelled' AND (new_row->>'finished_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','finished_at']::text[]=new_row-ARRAY['status','finished_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_agent_card_expiry' AND receipt.kind='api_agent_card_expiry' AND target_table='browser_personal_access_grants' AND verb='update' AND (receipt.source_variant='temporary_login' AND old_row->>'id'=root->>'temporary_login_grant_id' AND old_row->>'run_id'=root->>'run_id' AND old_row->>'status' IN ('pending','active') AND new_row->>'status'='expired' AND (new_row->>'revoked_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','revoked_at','updated_at']::text[]=new_row-ARRAY['status','revoked_at','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_agent_card_expiry' AND receipt.kind='api_agent_card_expiry' AND target_table='cloud_browser_sessions' AND verb='update' AND (receipt.source_variant='temporary_login' AND old_row->>'run_id'=root->>'run_id' AND old_row->>'status' IN ('active','allocating') AND new_row->>'status'='releasing' AND new_row->>'connect_capability_ciphertext' IS NULL AND new_row->>'origin_gate' IS NULL AND new_row->>'released_by'='expired_browser_login_card' AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND EXISTS(SELECT 1 FROM public.browser_personal_access_grants g WHERE g.id=(root->>'temporary_login_grant_id')::uuid AND g.session_id=(old_row->>'id')::uuid AND g.run_id=(root->>'run_id')::uuid AND g.organization_id=receipt.organization_id AND g.team_id=receipt.team_id AND g.isolation_state='active')) AND (old_row-ARRAY['status','connect_capability_ciphertext','origin_gate','released_by','updated_at']::text[]=new_row-ARRAY['status','connect_capability_ciphertext','origin_gate','released_by','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_push_presence_expiry' AND receipt.kind='api_push_presence_expiry' AND target_table='user_push_surface_presence' AND verb='delete' AND (old_row->>'id'=receipt.target_key AND (old_row->>'last_seen_at')::timestamp<statement_timestamp()-interval '90 seconds') AND (true) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_local_inference_expiry' AND receipt.kind='api_local_inference_expiry' AND target_table='local_inference_attempts' AND verb='update' AND (receipt.source_variant='primary' AND old_row->>'id'=receipt.target_key AND old_row->>'state' IN ('queued','leased','accepted') AND (old_row->>'deadline_at')::timestamp<=statement_timestamp() AND new_row->>'state'='expired' AND new_row->>'failure_reason'='deadline_exceeded' AND (new_row->>'terminal_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['state','failure_reason','terminal_at','updated_at']::text[]=new_row-ARRAY['state','failure_reason','terminal_at','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_local_inference_expiry' AND receipt.kind='api_local_inference_expiry' AND target_table='local_inference_attempts' AND verb='delete' AND (receipt.source_variant='terminal_attempt' AND old_row->>'id'=receipt.target_key AND old_row->>'state' IN ('completed','failed','cancelled','expired') AND (old_row->>'terminal_at')::timestamp<=statement_timestamp()-interval '1 hour') AND (true) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_local_inference_expiry' AND receipt.kind='api_local_inference_expiry' AND target_table='local_inference_frames' AND verb='delete' AND ((receipt.source_variant='terminal_attempt' AND old_row->>'attempt_id'=receipt.target_key) OR (receipt.source_variant='acknowledged_frame' AND old_row->>'id'=receipt.target_key AND (old_row->>'acknowledged_at')::timestamp<=statement_timestamp()-interval '1 hour')) AND (true) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_import_staging_expiry' AND receipt.kind='import_staging_expiry' AND target_table='comms_customer_import_batches' AND verb='update' AND (old_row->>'id'=receipt.target_key AND old_row->>'staging_present'='true' AND (old_row->>'expires_at')::timestamp<=statement_timestamp() AND (old_row->>'lease_until' IS NULL OR (old_row->>'lease_until')::timestamp<=statement_timestamp()) AND new_row->>'staging_ciphertext' IS NULL AND new_row->>'staging_present'='false' AND new_row->>'lease_token' IS NULL AND new_row->>'lease_until' IS NULL AND new_row->>'state'='expired' AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['staging_ciphertext','staging_present','lease_token','lease_until','state','updated_at']::text[]=new_row-ARRAY['staging_ciphertext','staging_present','lease_token','lease_until','state','updated_at']::text[]) THEN RETURN true; END IF;
IF control->>'operation'='dispatch_complete_vault_tombstone_erasure'
 AND receipt.kind='model_subscription_vault_erasure' AND target_table='model_subscription_vault_tombstones'
 AND verb='update' AND old_row->>'id'=receipt.target_key AND old_row->>'retirement_captured'='true'
 AND old_row->>'deleted_at' IS NULL AND new_row->>'deleted_at' IS NULL
 AND (new_row->>'attempts')::integer=(old_row->>'attempts')::integer+1
 AND (new_row->>'updated_at')::timestamp(3)>=statement_timestamp()::timestamp(3)
 AND (new_row->>'updated_at')::timestamp(3)<=clock_timestamp()::timestamp(3)
 AND (new_row->>'next_erasure_at')::timestamp(3)=(new_row->>'updated_at')::timestamp(3)+interval '10 minutes'
 AND ((new_row->>'last_error' IS NULL AND new_row->'last_erased_at'=new_row->'updated_at')
  OR (new_row->>'last_error'='Vault erasure deferred' AND new_row->'last_erased_at'=old_row->'last_erased_at'))
 AND (old_row-ARRAY['deleted_at','attempts','last_error','updated_at','last_erased_at','next_erasure_at']::text[]=new_row-ARRAY['deleted_at','attempts','last_error','updated_at','last_erased_at','next_erasure_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_workflow_step_expiry' AND receipt.kind='workflow_step_reap' AND target_table='workflow_step_runs' AND verb='update' AND (old_row->>'id'=receipt.target_key AND old_row->>'status'='running' AND ((old_row->>'lease_expires_at')::timestamp<=statement_timestamp() OR (old_row->>'deadline_at')::timestamp<=statement_timestamp()) AND new_row->>'status'='failed' AND new_row->>'error_message'=(CASE WHEN (root->>'lease_expires_at')::timestamp<=statement_timestamp() THEN 'Workflow step reclaimed: worker lease expired (the worker working this step crashed or stopped heartbeating).' ELSE 'Workflow step reclaimed: deadline expired while waiting on an external continuation.' END) AND new_row->>'lease_owner_id' IS NULL AND new_row->>'lease_expires_at' IS NULL AND new_row->>'deadline_at' IS NULL AND (new_row->>'finished_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','error_message','finished_at','lease_owner_id','lease_expires_at','deadline_at','updated_at']::text[]=new_row-ARRAY['status','error_message','finished_at','lease_owner_id','lease_expires_at','deadline_at','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_workflow_step_expiry' AND receipt.kind='workflow_step_reap' AND target_table='workflow_step_runs' AND verb='update' AND (old_row->>'workflow_run_id'=root->>'workflow_run_id' AND old_row->>'status' IN ('pending','blocked') AND new_row->>'status'='skipped' AND (new_row->>'finished_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','finished_at','updated_at']::text[]=new_row-ARRAY['status','finished_at','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_workflow_step_expiry' AND receipt.kind='workflow_step_reap' AND target_table='workflow_runs' AND verb='update' AND (old_row->>'id'=root->>'workflow_run_id' AND old_row->>'status' IN ('pending','running') AND new_row->>'status'='failed' AND new_row->>'summary'=(CASE WHEN (root->>'lease_expires_at')::timestamp<=statement_timestamp() THEN 'Workflow step reclaimed: worker lease expired (the worker working this step crashed or stopped heartbeating).' ELSE 'Workflow step reclaimed: deadline expired while waiting on an external continuation.' END) AND (new_row->>'finished_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['status','summary','finished_at','updated_at']::text[]=new_row-ARRAY['status','summary','finished_at','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_comms_reply_expiry' AND receipt.kind='stale_comms_reply' AND target_table='comms_messages' AND verb='update' AND (old_row->>'id'=receipt.target_key AND old_row->>'kind'='outbound' AND old_row->>'delivery_state' IN ('pending','dispatching') AND new_row->>'delivery_state' IN ('sent','failed','dispatching','delivery_unknown') AND (new_row->>'delivery_state'<>'sent' OR EXISTS(SELECT 1 FROM public.mailbox_send_actions a JOIN public.comms_streams s ON s.id=(root->>'stream_id')::uuid JOIN public.comms_endpoints e ON e.id=s.endpoint_id WHERE a.id=(new_row->>'send_action_id')::uuid AND a.client_request_id=(root->>'client_request_id')::uuid AND a.connection_id=e.mailbox_connection_id AND a.state='sent' AND a.organization_id=receipt.organization_id AND a.team_id=receipt.team_id AND a.isolation_state='active' AND s.organization_id=receipt.organization_id AND s.team_id=receipt.team_id AND s.isolation_state='active' AND e.organization_id=receipt.organization_id AND e.team_id=receipt.team_id AND e.isolation_state='active' AND new_row->>'rfc_message_id'=a.message_id AND new_row->>'provider_message_id'=a.message_id))) AND (old_row-ARRAY['delivery_state','send_action_id','rfc_message_id','provider_message_id']::text[]=new_row-ARRAY['delivery_state','send_action_id','rfc_message_id','provider_message_id']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_comms_reply_expiry' AND receipt.kind='stale_comms_reply' AND target_table='comms_messages' AND verb='update' AND (old_row->>'conversation_id'=root->>'conversation_id' AND old_row->>'stream_id'=root->>'stream_id' AND old_row->>'kind'='inbound' AND old_row->>'reply_claim_id'=root->>'client_request_id' AND old_row->>'replied_at' IS NULL AND old_row->>'no_reply_needed_at' IS NULL AND (new_row->>'replied_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['replied_at']::text[]=new_row-ARRAY['replied_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_comms_reply_expiry' AND receipt.kind='stale_comms_reply' AND target_table='comms_messages' AND verb='update' AND (old_row->>'conversation_id'=root->>'conversation_id' AND old_row->>'stream_id'=root->>'stream_id' AND old_row->>'reply_claim_id'=root->>'client_request_id' AND new_row->>'reply_claim_id' IS NULL) AND (old_row-ARRAY['reply_claim_id']::text[]=new_row-ARRAY['reply_claim_id']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_comms_reply_expiry' AND receipt.kind='stale_comms_reply' AND target_table='comms_streams' AND verb='update' AND (old_row->>'id'=root->>'stream_id' AND old_row->>'send_claim_id'=root->>'client_request_id' AND new_row->>'send_claim_id' IS NULL AND new_row->>'send_claimed_at' IS NULL AND new_row->>'send_claim_fence_revision' IS NULL AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['send_claim_id','send_claimed_at','send_claim_fence_revision','updated_at']::text[]=new_row-ARRAY['send_claim_id','send_claimed_at','send_claim_fence_revision','updated_at']::text[]) THEN RETURN true; END IF;
 IF control->>'operation'='dispatch_reduce_comms_reply_expiry' AND receipt.kind='stale_comms_reply' AND target_table='comms_conversations' AND verb='update' AND (old_row->>'id'=root->>'conversation_id' AND (new_row->>'revision')::integer=(old_row->>'revision')::integer+1 AND new_row->>'state' IN ('needs_routing','needs_reply','waiting_on_customer','resolved','snoozed','closed_inactivity') AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3)) AND (old_row-ARRAY['revision','oldest_needs_reply_at','latest_message_at','state','resolution_outcome','updated_at']::text[]=new_row-ARRAY['revision','oldest_needs_reply_at','latest_message_at','state','resolution_outcome','updated_at']::text[]) THEN RETURN true; END IF;
 RETURN false;
EXCEPTION WHEN data_exception THEN RETURN false;
END $write$;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('retire_subscription_mint_for_original_erasure');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_candidate_rows','dispatch_candidate_current','dispatch_variant_names','dispatch_read_vault_tombstone_erasure','dispatch_complete_vault_tombstone_erasure','dispatch_maintenance_receipt','dispatch_maintenance_write_permitted','session_source_metadata','current_control') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('security',ARRAY['subscription_credential_origins']);
SELECT security.record_table_contracts('public',ARRAY['agent_browsers','agent_cards','agent_delegations','agent_mailbox_messages','agent_reminders','agent_ticket_work','agent_trigger_deliveries','agent_triggers','agents','approval_requests','board_sources','browser_personal_access_grants','budget_reservations','calls','cloud_browser_sessions','comms_connections','comms_contact_identities','comms_customer_import_batches','comms_endpoints','comms_messages','comms_meta_page_connections','comms_subscriptions','dashboard_data_sources','email_messages','execution_leases','executor_conversation_leases','executor_standing_policies','executors','gmail_draft_actions','local_inference_attempts','local_inference_frames','mailbox_send_actions','message_embeddings','messages','model_subscription_credentials','model_subscription_vault_tombstones','model_subscriptions','product_integration_runs','product_team_enablements','projects','push_send_claims','queue_jobs','realtime_events','run_document_sessions','run_thread_pending_messages','runs','spreadsheet_heads','task_embeddings','task_sets','tasks','user_push_surface_presence','workflow_runs','workflow_step_runs']);

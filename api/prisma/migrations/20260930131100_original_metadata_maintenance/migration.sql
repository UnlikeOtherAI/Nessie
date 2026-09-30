DROP POLICY IF EXISTS fixed_sweep_metadata ON public."workflow_step_runs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."workflow_runs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."user_push_surface_presence";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."tasks";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."task_sets";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."task_embeddings";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."spreadsheet_heads";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."runs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."run_thread_pending_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."run_document_sessions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."realtime_events";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."queue_jobs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."push_send_claims";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."projects";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."product_team_enablements";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."product_integration_runs";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."model_subscription_vault_tombstones";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."message_embeddings";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."mailbox_send_actions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."local_inference_frames";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."local_inference_attempts";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."gmail_draft_actions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."executors";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."executor_standing_policies";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."executor_conversation_leases";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."execution_leases";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."email_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."dashboard_data_sources";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_subscriptions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_meta_page_connections";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_endpoints";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_customer_import_batches";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_contact_identities";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."comms_connections";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."cloud_browser_sessions";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."calls";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."budget_reservations";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."browser_personal_access_grants";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."board_sources";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."approval_requests";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agents";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_triggers";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_trigger_deliveries";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_ticket_work";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_reminders";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_mailbox_messages";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_delegations";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_cards";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."agent_browsers";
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
  RETURN QUERY WITH root AS (SELECT "attempts","created_at","credential_id","deleted_at","id","isolation_state","organization_id","retirement_captured","subscription_id","team_id","updated_at","user_id","vault_secret_name",(retirement_captured AND deleted_at IS NULL) AS due FROM public."model_subscription_vault_tombstones" WHERE "model_subscription_vault_tombstones".isolation_state='active' AND "model_subscription_vault_tombstones".organization_id IS NOT NULL AND "model_subscription_vault_tombstones".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','model_subscription_vault_erasure','sourceVariant','primary','targetTable','model_subscription_vault_tombstones','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('attempts',r."attempts",'created_at',r."created_at",'credential_id',r."credential_id",'deleted_at',r."deleted_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'retirement_captured',r."retirement_captured",'subscription_id',r."subscription_id",'team_id',r."team_id",'updated_at',r."updated_at",'user_id',r."user_id",'vault_secret_name',r."vault_secret_name"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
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
GRANT SELECT("attempts","created_at","credential_id","deleted_at","id","isolation_state","organization_id","retirement_captured","subscription_id","team_id","updated_at","user_id","vault_secret_name") ON public."model_subscription_vault_tombstones" TO nessie_dispatch_broker_owner;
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
CREATE OR REPLACE FUNCTION security.dispatch_sweep_proof(input jsonb) RETURNS security.sweep_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $proof$
DECLARE receipt security.sweep_claim_receipts; metadata jsonb; boot security.worker_boot_receipts; target_id uuid;
BEGIN
 IF input->>'kind'<>'sweep' OR input->>'fence' !~ '^[0-9a-f]{64}$' OR input->>'nonce' !~ '^[0-9a-f]{64}$'
  OR input->>'workerBootToken' !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Sweep receipt refused' USING ERRCODE='42501'; END IF;
 SELECT b.* INTO boot FROM security.worker_boot_receipts b JOIN security.scope_deployments d
  ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE b.id=(input->>'workerBootId')::uuid AND b.boot_digest=encode(public.digest(input->>'workerBootToken','sha256'),'hex')
   AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp() FOR SHARE OF b;
 SELECT c.target_id INTO target_id FROM security.sweep_claim_receipts c WHERE c.id=(input->>'receiptId')::uuid
  AND c.worker_boot_id=boot.id AND c.fence=input->>'fence';
 PERFORM 1 FROM security.sweep_target_refs r WHERE r.id=target_id FOR UPDATE;
 SELECT * INTO receipt FROM security.sweep_claim_receipts c WHERE c.id=(input->>'receiptId')::uuid
  AND c.worker_boot_id=boot.id AND c.fence=input->>'fence' AND c.nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
  AND c.settled_at IS NULL AND c.lease_expires_at>clock_timestamp() AND c.source_authority_ref IS NOT NULL FOR UPDATE;
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'Sweep receipt refused' USING ERRCODE='42501'; END IF;
 metadata := security.dispatch_candidate_current(receipt.kind,receipt.source_variant,receipt.target_key);
 IF metadata IS NULL OR metadata->>'revision'<>receipt.target_revision
  OR metadata->>'organizationId'<>receipt.organization_id::text OR metadata->>'teamId'<>receipt.team_id::text THEN
  RAISE EXCEPTION 'Sweep target revision changed' USING ERRCODE='42501'; END IF;
 IF boot.id IS NULL OR boot.expires_at<=clock_timestamp()
  OR receipt.lease_expires_at<=clock_timestamp() OR security.current_control() IS NULL
  OR (security.current_control()->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original sweep lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN receipt;
END $proof$;
-- The only durable handle here is the already-admitted original sweep receipt.
ALTER TABLE security.sweep_claim_receipts ADD COLUMN vault_erasure_handle_digest text,
 ADD COLUMN vault_erasure_read_at timestamptz;

CREATE FUNCTION security.dispatch_maintenance_begin(input jsonb,operation text,kind text,completion boolean DEFAULT false)
RETURNS security.sweep_claim_receipts LANGUAGE plpgsql SECURITY DEFINER VOLATILE
SET search_path=pg_catalog,security AS $begin$
DECLARE control jsonb:=security.require_control(input,operation,'nessie_dispatch_control');
 receipt security.sweep_claim_receipts;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']
  || CASE WHEN completion THEN ARRAY['outcome'] ELSE ARRAY[]::text[] END);
 IF completion AND (input->>'outcome' IS NULL OR input->>'outcome' NOT IN ('deleted','deferred')) THEN
  RAISE EXCEPTION 'Closed erasure outcome required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (control->>'organizationId')||':'||(control->>'teamId'),2300));
 receipt:=security.dispatch_sweep_proof(input);
 IF receipt.kind IS DISTINCT FROM kind OR receipt.principal_kind<>'service'
  OR receipt.source_authority_kind<>'mechanical_target'
  OR NOT security.dispatch_sweep_control_matches(control,receipt)
  OR receipt.admission_digest IS DISTINCT FROM receipt.nonce_digest
  OR receipt.admission_expires_at IS NULL OR receipt.admission_expires_at<=clock_timestamp()
  OR (control->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR NOT EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=receipt.source_authority_ref
   AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
  OR NOT security.source_authority_active(receipt.source_authority_ref,receipt.source_authority_fence,
   receipt.organization_id,receipt.team_id,receipt.principal_kind,receipt.principal_id,receipt.subject_version::text) THEN
  RAISE EXCEPTION 'Original maintenance receipt refused' USING ERRCODE='42501'; END IF;
 UPDATE security.sweep_claim_receipts SET effect_backend_pid=pg_backend_pid(),effect_full_xid=pg_current_xact_id()::text
  WHERE id=receipt.id;
 RETURN receipt;
END $begin$;
ALTER FUNCTION security.dispatch_maintenance_begin(jsonb,text,text,boolean) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_begin(jsonb,text,text,boolean) FROM PUBLIC;

CREATE FUNCTION security.dispatch_maintenance_receipt() RETURNS security.sweep_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $receipt$
DECLARE control jsonb:=security.current_control(); receipt security.sweep_claim_receipts;
BEGIN
 IF NOT pg_has_role(session_user,'nessie_dispatch_control','MEMBER') OR control IS NULL
  OR (control->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN RETURN NULL; END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE c.id=(control->>'authorityRef')::uuid AND security.dispatch_sweep_control_matches(control,c)
   AND c.settled_at IS NULL AND c.lease_expires_at>clock_timestamp()
   AND c.admission_expires_at>clock_timestamp() AND c.admission_digest=c.nonce_digest
   AND c.effect_backend_pid=pg_backend_pid() AND c.effect_full_xid=pg_current_xact_id()::text
   AND c.principal_kind='service' AND c.source_authority_kind='mechanical_target'
   AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp()
   AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=c.source_authority_ref
    AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
   AND security.source_authority_active(c.source_authority_ref,c.source_authority_fence,c.organization_id,c.team_id,
    c.principal_kind,c.principal_id,c.subject_version::text);
 RETURN receipt;
END $receipt$;
ALTER FUNCTION security.dispatch_maintenance_receipt() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_receipt() FROM PUBLIC;

CREATE FUNCTION security.dispatch_maintenance_finish() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $finish$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt();
BEGIN
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'Original maintenance lifetime expired' USING ERRCODE='42501'; END IF;
 UPDATE security.sweep_claim_receipts SET effect_terminal=true,settled_at=statement_timestamp() WHERE id=receipt.id;
END $finish$;
ALTER FUNCTION security.dispatch_maintenance_finish() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_finish() FROM PUBLIC;

CREATE FUNCTION security.dispatch_maintenance_write_permitted(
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
 IF control->>'operation'='dispatch_complete_vault_tombstone_erasure' AND receipt.kind='model_subscription_vault_erasure' AND target_table='model_subscription_vault_tombstones' AND verb='update' AND (old_row->>'id'=receipt.target_key AND old_row->>'retirement_captured'='true' AND old_row->>'deleted_at' IS NULL AND (new_row->>'updated_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND (((new_row->>'deleted_at')::timestamp(3)=statement_timestamp()::timestamp(3) AND new_row->'attempts'=old_row->'attempts' AND new_row->>'last_error' IS NULL) OR (new_row->>'deleted_at' IS NULL AND (new_row->>'attempts')::integer=(old_row->>'attempts')::integer+1 AND new_row->>'last_error'='Vault erasure deferred'))) AND (old_row-ARRAY['deleted_at','attempts','last_error','updated_at']::text[]=new_row-ARRAY['deleted_at','attempts','last_error','updated_at']::text[]) THEN RETURN true; END IF;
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
ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;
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

CREATE FUNCTION security.dispatch_reduce_comms_reply_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $comms$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_comms_reply_expiry','stale_comms_reply'); message record; stream record; endpoint record;
 conversation record; action record; next_state text; current_state text; oldest timestamp; newest timestamp;
 changed boolean:=false; fence_unchanged boolean; explicit_state boolean; retain_action boolean:=false;
 next_conversation_state public."CommsConversationState"; clear_outcome boolean:=false;
BEGIN
 SELECT NULL::uuid AS id,NULL::text AS state,NULL::text AS message_id,NULL::uuid AS client_request_id,
  NULL::uuid AS connection_id INTO action;
 SELECT id,stream_id,conversation_id,client_request_id,send_action_id,delivery_state,created_at,dispatched_at
  INTO message FROM public.comms_messages WHERE id=receipt.target_key::uuid
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
   AND kind='outbound' AND client_request_id IS NOT NULL;
 IF message.id IS NULL OR message.stream_id IS NULL OR message.delivery_state NOT IN ('pending','dispatching') THEN
  PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 SELECT id,endpoint_id,send_claim_id,send_claim_fence_revision INTO stream FROM public.comms_streams
  WHERE id=message.stream_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
 IF stream.id IS NULL THEN PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(stream.endpoint_id::text));
 PERFORM pg_advisory_xact_lock(hashtext(stream.id::text));
 SELECT id,mailbox_connection_id,meta_page_connection_id INTO endpoint FROM public.comms_endpoints
  WHERE id=stream.endpoint_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active';
 SELECT id,endpoint_id,send_claim_id,send_claim_fence_revision INTO stream FROM public.comms_streams
  WHERE id=message.stream_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' FOR UPDATE;
 SELECT id,state,send_fence_revision INTO conversation FROM public.comms_conversations
  WHERE id=message.conversation_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' FOR UPDATE;
 SELECT delivery_state INTO current_state FROM public.comms_messages WHERE id=message.id
  AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active' FOR UPDATE;
 IF conversation.id IS NULL OR current_state NOT IN ('pending','dispatching') THEN
  PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 IF endpoint.meta_page_connection_id IS NOT NULL THEN
  IF COALESCE(CASE WHEN current_state='dispatching' THEN message.dispatched_at END,message.created_at)
    >statement_timestamp()-interval '2 minutes' THEN
   PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
  next_state:=CASE WHEN current_state='dispatching' THEN 'delivery_unknown' ELSE 'failed' END;
 ELSE
  SELECT id,state,message_id,client_request_id,connection_id INTO action FROM public.mailbox_send_actions
   WHERE organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active'
    AND client_request_id=message.client_request_id AND connection_id=endpoint.mailbox_connection_id
   ORDER BY id LIMIT 1;
  IF action.id IS NULL AND message.send_action_id IS NOT NULL THEN
   SELECT id,state,message_id,client_request_id,connection_id INTO action FROM public.mailbox_send_actions
    WHERE id=message.send_action_id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
     AND isolation_state='active';
  END IF;
  IF action.id IS NOT NULL AND (action.client_request_id IS DISTINCT FROM message.client_request_id
   OR action.connection_id IS DISTINCT FROM endpoint.mailbox_connection_id) THEN
   next_state:='delivery_unknown'; retain_action:=true;
  ELSIF action.state='sent' THEN next_state:='sent';
  ELSIF action.state IN ('dispatching','delivery_unknown') THEN next_state:=action.state::text;
  ELSIF endpoint.mailbox_connection_id IS NULL THEN next_state:='delivery_unknown'; retain_action:=true;
  ELSIF message.created_at<=statement_timestamp()-interval '2 minutes' THEN next_state:='failed';
  ELSE PERFORM security.dispatch_maintenance_finish(); RETURN '{"changed":false}'::jsonb; END IF;
 END IF;
 UPDATE public.comms_messages SET delivery_state=next_state::public."CommsDeliveryState",
  send_action_id=CASE WHEN endpoint.meta_page_connection_id IS NOT NULL OR retain_action THEN send_action_id ELSE action.id END,
  rfc_message_id=CASE WHEN endpoint.meta_page_connection_id IS NOT NULL OR retain_action THEN rfc_message_id ELSE action.message_id END,
  provider_message_id=CASE WHEN next_state='sent' THEN action.message_id ELSE provider_message_id END
  WHERE id=message.id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' AND delivery_state IN ('pending','dispatching');
 changed:=FOUND;
 IF changed AND next_state IN ('sent','failed') THEN
  IF next_state='sent' THEN
   UPDATE public.comms_messages SET replied_at=statement_timestamp() WHERE conversation_id=message.conversation_id
    AND stream_id=message.stream_id AND kind='inbound' AND reply_claim_id=message.client_request_id
    AND replied_at IS NULL AND no_reply_needed_at IS NULL AND organization_id=receipt.organization_id
    AND team_id=receipt.team_id AND isolation_state='active';
  END IF;
  UPDATE public.comms_messages SET reply_claim_id=NULL WHERE conversation_id=message.conversation_id
   AND stream_id=message.stream_id AND reply_claim_id=message.client_request_id
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  SELECT min(occurred_at) INTO oldest FROM public.comms_messages WHERE conversation_id=message.conversation_id
   AND kind='inbound' AND imported_at IS NULL AND replied_at IS NULL AND no_reply_needed_at IS NULL
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  SELECT max(occurred_at) INTO newest FROM public.comms_messages WHERE conversation_id=message.conversation_id
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  fence_unchanged:=stream.send_claim_id=message.client_request_id
   AND stream.send_claim_fence_revision=conversation.send_fence_revision;
  explicit_state:=NOT COALESCE(fence_unchanged,false) AND conversation.state IN ('resolved','snoozed','closed_inactivity');
  UPDATE public.comms_streams SET send_claim_id=NULL,send_claimed_at=NULL,send_claim_fence_revision=NULL,
   updated_at=statement_timestamp() WHERE id=stream.id AND send_claim_id=message.client_request_id
    AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  next_conversation_state:=conversation.state;
  IF conversation.state<>'needs_routing' AND NOT COALESCE(explicit_state,false) THEN
   IF oldest IS NOT NULL THEN next_conversation_state:='needs_reply'; clear_outcome:=true;
   ELSIF next_state='sent' AND (COALESCE(fence_unchanged,false)
    OR conversation.state IN ('needs_reply','waiting_on_customer')) THEN
    next_conversation_state:='waiting_on_customer'; clear_outcome:=true;
   END IF;
  END IF;
  IF clear_outcome THEN
   UPDATE public.comms_conversations SET revision=revision+1,oldest_needs_reply_at=oldest,latest_message_at=newest,
    state=next_conversation_state,resolution_outcome=NULL,updated_at=statement_timestamp()
    WHERE id=conversation.id AND organization_id=receipt.organization_id AND team_id=receipt.team_id
     AND isolation_state='active';
  ELSE
   UPDATE public.comms_conversations SET revision=revision+1,oldest_needs_reply_at=oldest,latest_message_at=newest,
    state=next_conversation_state,updated_at=statement_timestamp() WHERE id=conversation.id
     AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
  END IF;
 END IF;
 PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $comms$;

CREATE FUNCTION security.dispatch_reduce_import_staging_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $import$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_import_staging_expiry','import_staging_expiry'); changed boolean;
BEGIN
 UPDATE public.comms_customer_import_batches SET staging_ciphertext=NULL,staging_present=false,
  lease_token=NULL,lease_until=NULL,state='expired',updated_at=statement_timestamp()
  WHERE id=receipt.target_key::uuid AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' AND staging_present AND expires_at<=statement_timestamp()
   AND (lease_until IS NULL OR lease_until<=statement_timestamp());
 changed:=FOUND; PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $import$;

CREATE FUNCTION security.dispatch_read_vault_tombstone_erasure(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $read$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_read_vault_tombstone_erasure','model_subscription_vault_erasure'); handle text;
BEGIN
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

CREATE FUNCTION security.dispatch_complete_vault_tombstone_erasure(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $complete$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_complete_vault_tombstone_erasure','model_subscription_vault_erasure',true); completed boolean;
BEGIN
 IF receipt.vault_erasure_read_at IS NULL OR receipt.vault_erasure_handle_digest IS NULL THEN
  RAISE EXCEPTION 'Original erasure read receipt required' USING ERRCODE='42501'; END IF;
 UPDATE public.model_subscription_vault_tombstones t SET
  deleted_at=CASE WHEN input->>'outcome'='deleted' THEN statement_timestamp() ELSE NULL END,
  attempts=CASE WHEN input->>'outcome'='deferred' THEN attempts+1 ELSE attempts END,
  last_error=CASE WHEN input->>'outcome'='deferred' THEN 'Vault erasure deferred' ELSE NULL END,
  updated_at=statement_timestamp()
  WHERE t.id=receipt.target_key::uuid AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id
   AND t.isolation_state='active' AND t.retirement_captured AND t.deleted_at IS NULL
   AND encode(public.digest(t.vault_secret_name,'sha256'),'hex')=receipt.vault_erasure_handle_digest
   AND EXISTS(SELECT 1 FROM security.subscription_credential_origins o WHERE o.credential_id=t.credential_id
    AND o.subscription_id=t.subscription_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
    AND o.user_id=t.user_id AND o.vault_secret_name=t.vault_secret_name)
   AND NOT EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
    AND (c.id=t.credential_id OR c.vault_secret_name=t.vault_secret_name));
 completed:=FOUND AND input->>'outcome'='deleted'; PERFORM security.dispatch_maintenance_finish();
 RETURN jsonb_build_object('completed',completed);
END $complete$;

ALTER FUNCTION security.dispatch_reduce_approval_expiry(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_approval_expiry(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_approval_expiry(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_reduce_agent_card_expiry(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_agent_card_expiry(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_agent_card_expiry(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_reduce_push_presence_expiry(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_push_presence_expiry(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_push_presence_expiry(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_reduce_local_inference_expiry(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_local_inference_expiry(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_local_inference_expiry(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_reduce_workflow_step_expiry(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_workflow_step_expiry(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_workflow_step_expiry(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_reduce_comms_reply_expiry(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_comms_reply_expiry(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_comms_reply_expiry(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_reduce_import_staging_expiry(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_reduce_import_staging_expiry(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_reduce_import_staging_expiry(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_read_vault_tombstone_erasure(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_read_vault_tombstone_erasure(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_read_vault_tombstone_erasure(jsonb) TO nessie_dispatch_control;
ALTER FUNCTION security.dispatch_complete_vault_tombstone_erasure(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_complete_vault_tombstone_erasure(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_complete_vault_tombstone_erasure(jsonb) TO nessie_dispatch_control;
CREATE OR REPLACE FUNCTION security.guard_content_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $owner$
DECLARE scope jsonb; row_data jsonb := to_jsonb(NEW); previous jsonb;
  org_column text := TG_ARGV[0]; team_column text := TG_ARGV[1]; default_kind text := TG_ARGV[2];
BEGIN
  -- Explicit offline migration role only; never an application/system GUC.
  IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF current_user='nessie_dispatch_broker_owner' AND TG_TABLE_SCHEMA='public' AND TG_OP='UPDATE' THEN
   IF security.dispatch_maintenance_write_permitted(TG_TABLE_NAME,'update',to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME='mcp_oauth_secret' AND TG_OP='UPDATE' AND current_user='nessie_auth_broker_owner' THEN
   IF security.current_control()->>'operation' IN ('auth_publish_mcp_api_key_secret',
     'auth_publish_mcp_team_client_secret','auth_publish_hubspot_secret')
    AND (to_jsonb(NEW)-ARRAY['credential_audience','credential_placement_id'])
     IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['credential_audience','credential_placement_id']) THEN
    RETURN NEW;
   END IF;
  END IF;
  IF TG_OP='UPDATE' THEN
    previous := to_jsonb(OLD);
    IF row_data->org_column IS DISTINCT FROM previous->org_column
      OR row_data->team_column IS DISTINCT FROM previous->team_column
      OR row_data->'isolation_state' IS DISTINCT FROM previous->'isolation_state'
      OR row_data->'data_kind' IS DISTINCT FROM previous->'data_kind'
      OR row_data->'control_provenance_digest' IS DISTINCT FROM previous->'control_provenance_digest' THEN
      RAISE EXCEPTION 'Immutable isolation ownership' USING ERRCODE='23514';
    END IF;
  END IF;
  IF current_user='nessie_dispatch_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_TABLE_NAME='queue_jobs' AND TG_OP='UPDATE' THEN
    IF to_regprocedure('security.dispatch_queue_transition_permitted(jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Dispatch transition authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.dispatch_queue_transition_permitted(previous,row_data) THEN
      RAISE EXCEPTION 'Dispatch transition refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_policy_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_OP IN ('INSERT','UPDATE') AND ((TG_TABLE_NAME='inference_providers' AND row_data->>'data_kind'='ORG_PROVIDER_POLICY') OR (TG_TABLE_NAME='inference_credential_bindings' AND row_data->>'data_kind'='ORG_BROKER_CREDENTIAL') OR (TG_TABLE_NAME='inference_models' AND row_data->>'data_kind'='ORG_MODEL_POLICY') OR (TG_TABLE_NAME='inference_routing_profiles' AND row_data->>'data_kind'='ORG_ROUTING_POLICY') OR (TG_TABLE_NAME='inference_routing_profile_revisions' AND row_data->>'data_kind'='ORG_POLICY_REVISION') OR (TG_TABLE_NAME='policy_rules' AND row_data->>'data_kind'='ORG_ACCESS_POLICY') OR (TG_TABLE_NAME='policy_bindings' AND row_data->>'data_kind'='ORG_ACCESS_BINDING') OR (TG_TABLE_NAME='budgets' AND row_data->>'data_kind'='ORG_CAP_POLICY') OR (TG_TABLE_NAME='model_pricing_profiles' AND row_data->>'data_kind'='APPROVED_RATE_POLICY') OR (TG_TABLE_NAME='email_domains' AND row_data->>'data_kind'='ORG_DOMAIN_AUTHORITY') OR (TG_TABLE_NAME='scoped_settings' AND row_data->>'data_kind'='ORG_ACCESS_SETTING') OR (TG_TABLE_NAME='local_inference_policy_versions' AND row_data->>'data_kind'='ORG_POLICY_VERSION')) THEN
    IF row_data->>team_column IS NOT NULL OR row_data->>'control_provenance_digest' !~ '^[0-9a-f]{64}$'
      OR row_data->>'control_provenance_digest' IS NULL
      OR to_regprocedure('security.policy_control_write_permitted(text,text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Control branch proof is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.policy_control_write_permitted(TG_TABLE_NAME,TG_OP,COALESCE(previous,'{}'::jsonb),row_data) THEN
      RAISE EXCEPTION 'Control branch refused' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN NEW := jsonb_populate_record(NEW,row_data || '{"isolation_state":"active"}'::jsonb); END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_descriptor_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_OP IN ('INSERT','UPDATE') AND ((TG_TABLE_NAME='tool_registry_entries' AND row_data->>'data_kind'='PLATFORM_DESCRIPTOR') OR (TG_TABLE_NAME='mcp_catalog_entries' AND row_data->>'data_kind'='PLATFORM_DESCRIPTOR') OR (TG_TABLE_NAME='mcp_server_health' AND row_data->>'data_kind'='PUBLIC_DESCRIPTOR_HEALTH') OR (TG_TABLE_NAME='mcp_oauth_clients' AND row_data->>'data_kind'='ISSUER_REGISTRATION')) THEN
    IF row_data->>team_column IS NOT NULL OR row_data->>'control_provenance_digest' !~ '^[0-9a-f]{64}$'
      OR row_data->>'control_provenance_digest' IS NULL
      OR to_regprocedure('security.descriptor_control_write_permitted(text,text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Control branch proof is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.descriptor_control_write_permitted(TG_TABLE_NAME,TG_OP,COALESCE(previous,'{}'::jsonb),row_data) THEN
      RAISE EXCEPTION 'Control branch refused' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN NEW := jsonb_populate_record(NEW,row_data || '{"isolation_state":"active"}'::jsonb); END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_auth_broker_owner' AND TG_TABLE_SCHEMA='public' AND TG_OP='UPDATE'
    AND TG_TABLE_NAME IN ('agent_triggers','workflow_installations','outcome_jobs','task_sets','agent_todos','agent_reminders','agent_ticket_work','gmail_draft_actions','dashboard_data_sources','board_sources','comms_connections','comms_endpoints','comms_meta_page_connections','product_integration_runs','product_team_enablements','executor_standing_policies','mailbox_send_actions')
    AND row_data-ARRAY['source_authority_ref','source_authority_fence']
      IS NOT DISTINCT FROM previous-ARRAY['source_authority_ref','source_authority_fence'] THEN
    IF to_regprocedure('security.auth_source_capture_permitted(text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Source capture authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.auth_source_capture_permitted(TG_TABLE_NAME,previous,row_data) THEN
      RAISE EXCEPTION 'Source capture refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  scope := security.require_team_scope();
  IF (row_data->>org_column IS NOT NULL AND row_data->>org_column<>scope->>'organizationId')
    OR (row_data->>team_column IS NOT NULL AND row_data->>team_column<>scope->>'teamId') THEN
    RAISE EXCEPTION 'Owner mismatch' USING ERRCODE='23514';
  END IF;
  IF default_kind<>'' AND row_data->>'data_kind' IS NOT NULL AND row_data->>'data_kind'<>default_kind THEN
    RAISE EXCEPTION 'Serving writes require the private kind' USING ERRCODE='23514';
  END IF;
  IF row_data->>'control_provenance_digest' IS NOT NULL THEN
    RAISE EXCEPTION 'Serving writes cannot supply control provenance' USING ERRCODE='23514';
  END IF;
  row_data := row_data || jsonb_build_object(org_column,scope->>'organizationId',team_column,scope->>'teamId','isolation_state','active');
  IF default_kind<>'' THEN row_data := row_data || jsonb_build_object('data_kind',default_kind); END IF;
  NEW := jsonb_populate_record(NEW,row_data);
  RETURN NEW;
END $owner$;
CREATE OR REPLACE FUNCTION security.guard_mechanical_write() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE scope jsonb := security.verified_scope(); target security.sweep_target_refs; prepared jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_TABLE_NAME='queue_jobs' AND TG_OP='UPDATE'
  AND pg_has_role(session_user,'nessie_dispatch_control','MEMBER') THEN
  IF NOT security.dispatch_queue_transition_permitted(to_jsonb(OLD),to_jsonb(NEW)) THEN
   RAISE EXCEPTION 'Fixed dispatch transition refused' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF pg_has_role(session_user,'nessie_dispatch_control','MEMBER') THEN
  IF security.dispatch_maintenance_write_permitted(TG_TABLE_NAME,lower(TG_OP),to_jsonb(OLD),to_jsonb(NEW)) THEN
   IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
 END IF;
 IF scope IS NULL THEN RAISE EXCEPTION 'Original scope required' USING ERRCODE='42501'; END IF;
 IF scope->>'scopeMode' IS DISTINCT FROM 'mechanical' THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT r.* INTO target FROM security.sweep_target_refs r WHERE r.id=(scope->>'sweepTargetId')::uuid FOR UPDATE;
 IF target.id IS NULL THEN RAISE EXCEPTION 'Original target required' USING ERRCODE='42501'; END IF;
 IF TG_OP<>'DELETE' THEN
  prepared := security.prepare_mechanical_write_values(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW),lower(TG_OP));
  IF prepared IS NULL THEN RAISE EXCEPTION 'Mechanical values refused' USING ERRCODE='42501'; END IF;
  NEW := jsonb_populate_record(NEW,prepared);
 END IF;
 IF TG_OP='UPDATE' AND NOT security.mechanical_update_permitted(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Mechanical write columns refused' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $write$;
CREATE OR REPLACE FUNCTION security.normalize_customer_import_source() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $source$
DECLARE s jsonb; item text; expected_page uuid; expected_version uuid;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF current_user='nessie_dispatch_broker_owner' AND TG_OP='UPDATE' THEN
  IF security.dispatch_maintenance_write_permitted(TG_TABLE_NAME,'update',to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 END IF;
 s:=security.require_team_scope();
 IF s->>'principalKind'<>'user' OR s->>'authorityKind'<>'human_session'
   OR NEW.owner_subject IS DISTINCT FROM s->>'principalId' THEN
  RAISE EXCEPTION 'Original import owner required' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  FOREACH item IN ARRAY ARRAY['owner_subject','authority_id','authority_updated_at','provider','source',
    'source_hash','source_page_id','source_version_id','source_attachment_id','source_attachment_fingerprint'] LOOP
   IF to_jsonb(NEW)->item IS DISTINCT FROM to_jsonb(OLD)->item THEN
    RAISE EXCEPTION 'Immutable import source' USING ERRCODE='23514';
   END IF;
  END LOOP;
 END IF;
 IF jsonb_typeof(NEW.source) IS DISTINCT FROM 'object'
  OR NOT NEW.source ?& ARRAY['kind','filename','hash','pageId','versionId','savedAt','native']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.source) k
    WHERE k NOT IN ('kind','filename','hash','pageId','versionId','savedAt','native'))
  OR jsonb_typeof(NEW.source->'filename') IS DISTINCT FROM 'string'
  OR jsonb_typeof(NEW.source->'hash') IS DISTINCT FROM 'string'
  OR jsonb_typeof(NEW.source->'native') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(NEW.source->'savedAt') NOT IN ('string','null')
  OR NEW.source->>'hash' IS DISTINCT FROM NEW.source_hash THEN
  RAISE EXCEPTION 'Closed import source required' USING ERRCODE='23514';
 END IF;
 IF NEW.source->>'kind'='upload' THEN
  IF NEW.source->'pageId' IS DISTINCT FROM 'null'::jsonb OR NEW.source->'versionId' IS DISTINCT FROM 'null'::jsonb
    OR NEW.source_page_id IS NOT NULL OR NEW.source_version_id IS NOT NULL
    OR NEW.source_attachment_id IS NOT NULL OR NEW.source_attachment_fingerprint IS NOT NULL THEN
   RAISE EXCEPTION 'Upload has no local document reference' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.source->>'kind'='document' THEN
  IF jsonb_typeof(NEW.source->'pageId') IS DISTINCT FROM 'string'
   OR jsonb_typeof(NEW.source->'versionId') IS DISTINCT FROM 'string'
   OR NEW.source_attachment_id IS NULL OR NEW.source_attachment_fingerprint IS NULL THEN
   RAISE EXCEPTION 'Exact immutable document source required' USING ERRCODE='23514';
  END IF;
  expected_page := (NEW.source->>'pageId')::uuid; expected_version := (NEW.source->>'versionId')::uuid;
  IF (NEW.source_page_id IS NOT NULL AND NEW.source_page_id<>expected_page)
   OR (NEW.source_version_id IS NOT NULL AND NEW.source_version_id<>expected_version) THEN
   RAISE EXCEPTION 'Document projection mismatch' USING ERRCODE='23514';
  END IF;
  NEW.source_page_id := expected_page; NEW.source_version_id := expected_version;
 ELSE RAISE EXCEPTION 'Unknown import source' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
EXCEPTION WHEN invalid_text_representation THEN
 RAISE EXCEPTION 'Invalid document source' USING ERRCODE='23514';
END $source$;
CREATE OR REPLACE FUNCTION public.protect_archived_board_tasks() RETURNS TRIGGER AS $$
DECLARE project UUID; old_board UUID; new_board UUID;
BEGIN
  IF current_user='nessie_dispatch_broker_owner' AND TG_OP='UPDATE' THEN
   IF security.dispatch_maintenance_write_permitted('tasks','update',to_jsonb(OLD),to_jsonb(NEW))
    AND NOT EXISTS(SELECT 1 FROM public.boards b WHERE b.id=NEW.board_id AND b.archived_at IS NOT NULL) THEN
    RETURN NEW;
   END IF;
  END IF;
  project := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
  PERFORM 1 FROM projects WHERE id = project FOR UPDATE;
  IF TG_OP <> 'INSERT' THEN old_board := OLD.board_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_board := NEW.board_id; END IF;
  IF EXISTS (SELECT 1 FROM projects WHERE id = project) AND EXISTS (SELECT 1 FROM boards WHERE id IN (old_board, new_board) AND archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'BOARD_ARCHIVED';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='protect_archived_board_tasks'
 AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function'
 AND r.signature=p.proargtypes::text;
GRANT SELECT("action","agent_id","expires_at","id","isolation_state","organization_id","run_id","status","team_id","updated_at") ON public."approval_requests" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."approval_requests" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("agent_id","id","isolation_state","organization_id","status","team_id") ON public."runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."runs" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("board_id","id","isolation_state","organization_id","run_id","team_id") ON public."tasks" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."tasks" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","status","team_id") ON public."agents" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."agents" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("archived_at","id","isolation_state","organization_id","team_id") ON public."boards" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."boards" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("agent_id","expires_at","id","isolation_state","maintenance_metadata_captured","organization_id","run_id","status","team_id","temporary_login_grant_id","thread_id","wait_run_id") ON public."agent_cards" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."agent_cards" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("agent_id","id","isolation_state","organization_id","run_id","session_id","status","team_id","thread_id") ON public."browser_personal_access_grants" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."browser_personal_access_grants" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","run_id","status","team_id") ON public."cloud_browser_sessions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."cloud_browser_sessions" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","team_id","vault_secret_name") ON public."model_subscription_credentials" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."model_subscription_credentials" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("attempts","credential_id","deleted_at","id","isolation_state","organization_id","retirement_captured","subscription_id","team_id","user_id","vault_secret_name") ON public."model_subscription_vault_tombstones" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."model_subscription_vault_tombstones" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("client_request_id","conversation_id","created_at","delivery_state","dispatched_at","id","imported_at","isolation_state","kind","no_reply_needed_at","occurred_at","organization_id","provider_message_id","replied_at","reply_claim_id","rfc_message_id","send_action_id","stream_id","team_id") ON public."comms_messages" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."comms_messages" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("endpoint_id","id","isolation_state","organization_id","send_claim_fence_revision","send_claim_id","team_id") ON public."comms_streams" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."comms_streams" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","mailbox_connection_id","meta_page_connection_id","organization_id","team_id") ON public."comms_endpoints" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."comms_endpoints" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","revision","send_fence_revision","state","team_id") ON public."comms_conversations" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."comms_conversations" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("client_request_id","connection_id","id","isolation_state","message_id","organization_id","state","team_id") ON public."mailbox_send_actions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."mailbox_send_actions" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("deadline_at","id","isolation_state","lease_expires_at","organization_id","status","team_id","workflow_run_id") ON public."workflow_step_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."workflow_step_runs" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","organization_id","status","team_id") ON public."workflow_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."workflow_runs" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("deadline_at","id","isolation_state","organization_id","state","team_id","terminal_at") ON public."local_inference_attempts" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."local_inference_attempts" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("acknowledged_at","attempt_id","id","isolation_state","organization_id","team_id") ON public."local_inference_frames" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."local_inference_frames" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("id","isolation_state","last_seen_at","organization_id","team_id") ON public."user_push_surface_presence" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."user_push_surface_presence" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT SELECT("expires_at","id","isolation_state","lease_until","organization_id","staging_present","team_id") ON public."comms_customer_import_batches" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_metadata ON public."comms_customer_import_batches" FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);
GRANT UPDATE("status","updated_at") ON public."approval_requests" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."approval_requests" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("finished_at","status") ON public."runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."runs" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("status","updated_at") ON public."tasks" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."tasks" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("status","updated_at") ON public."agents" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."agents" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("status","updated_at") ON public."agent_cards" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."agent_cards" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("revoked_at","status","updated_at") ON public."browser_personal_access_grants" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."browser_personal_access_grants" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("connect_capability_ciphertext","origin_gate","released_by","status","updated_at") ON public."cloud_browser_sessions" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."cloud_browser_sessions" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("failure_reason","state","terminal_at","updated_at") ON public."local_inference_attempts" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."local_inference_attempts" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("lease_token","lease_until","staging_ciphertext","staging_present","state","updated_at") ON public."comms_customer_import_batches" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."comms_customer_import_batches" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("attempts","deleted_at","last_error","updated_at") ON public."model_subscription_vault_tombstones" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."model_subscription_vault_tombstones" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("deadline_at","error_message","finished_at","lease_expires_at","lease_owner_id","status","updated_at") ON public."workflow_step_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."workflow_step_runs" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("finished_at","status","summary","updated_at") ON public."workflow_runs" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."workflow_runs" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("delivery_state","provider_message_id","replied_at","reply_claim_id","rfc_message_id","send_action_id") ON public."comms_messages" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."comms_messages" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("send_claim_fence_revision","send_claim_id","send_claimed_at","updated_at") ON public."comms_streams" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."comms_streams" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT UPDATE("latest_message_at","oldest_needs_reply_at","resolution_outcome","revision","state","updated_at") ON public."comms_conversations" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_update ON public."comms_conversations" FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');
GRANT DELETE ON public."local_inference_frames" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_delete ON public."local_inference_frames" FOR DELETE TO nessie_dispatch_broker_owner USING(isolation_state='active');
GRANT DELETE ON public."local_inference_attempts" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_delete ON public."local_inference_attempts" FOR DELETE TO nessie_dispatch_broker_owner USING(isolation_state='active');
GRANT DELETE ON public."user_push_surface_presence" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_maintenance_delete ON public."user_push_surface_presence" FOR DELETE TO nessie_dispatch_broker_owner USING(isolation_state='active');
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."comms_customer_import_batches" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public."model_subscription_vault_tombstones" FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();
GRANT SELECT(credential_id,subscription_id,organization_id,team_id,user_id,vault_secret_name)
 ON security.subscription_credential_origins TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_original_retirement_metadata ON security.subscription_credential_origins FOR SELECT
 TO nessie_dispatch_broker_owner USING(true);
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_candidate_rows','dispatch_candidate_current','dispatch_variant_names','dispatch_sweep_proof','guard_content_owner','guard_mechanical_write','normalize_customer_import_source') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_maintenance_begin','dispatch_maintenance_receipt','dispatch_maintenance_finish','dispatch_maintenance_write_permitted','dispatch_reduce_approval_expiry','dispatch_reduce_agent_card_expiry','dispatch_reduce_push_presence_expiry','dispatch_reduce_local_inference_expiry','dispatch_reduce_workflow_step_expiry','dispatch_reduce_comms_reply_expiry','dispatch_reduce_import_staging_expiry','dispatch_read_vault_tombstone_erasure','dispatch_complete_vault_tombstone_erasure');
SELECT security.record_table_contracts('public',ARRAY['agent_browsers','agent_cards','agent_delegations','agent_mailbox_messages','agent_reminders','agent_ticket_work','agent_trigger_deliveries','agent_triggers','agents','approval_requests','board_sources','boards','browser_personal_access_grants','budget_reservations','calls','cloud_browser_sessions','comms_connections','comms_contact_identities','comms_conversations','comms_customer_import_batches','comms_endpoints','comms_messages','comms_meta_page_connections','comms_streams','comms_subscriptions','dashboard_data_sources','email_messages','execution_leases','executor_conversation_leases','executor_standing_policies','executors','gmail_draft_actions','local_inference_attempts','local_inference_frames','mailbox_send_actions','message_embeddings','messages','model_subscription_credentials','model_subscription_vault_tombstones','product_integration_runs','product_team_enablements','projects','push_send_claims','queue_jobs','realtime_events','run_document_sessions','run_thread_pending_messages','runs','spreadsheet_heads','task_embeddings','task_sets','tasks','user_push_surface_presence','workflow_runs','workflow_step_runs']);
SELECT security.record_table_contracts('security',ARRAY['sweep_claim_receipts','subscription_credential_origins']);

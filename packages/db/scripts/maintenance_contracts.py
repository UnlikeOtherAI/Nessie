"""Closed source/column/value contracts for original-receipt metadata reductions."""
from reference_sql import lit

LEASE = 'Workflow step reclaimed: worker lease expired (the worker working this step crashed or stopped heartbeating).'
DEADLINE = 'Workflow step reclaimed: deadline expired while waiting on an external continuation.'
SUMMARY = f"CASE WHEN (root->>'lease_expires_at')::timestamp<=statement_timestamp() THEN {lit(LEASE)} ELSE {lit(DEADLINE)} END"
WRITES = []


def clock(*fields):
    return ' AND '.join(f"(new_row->>{lit(f)})::timestamp(3)=statement_timestamp()::timestamp(3)" for f in fields)


def fixed(operation, kind, table, fields, predicate, verb='update'):
    WRITES.append({'operation': 'dispatch_'+operation, 'kind': kind, 'table': table,
                   'fields': fields.split(), 'predicate': predicate, 'verb': verb})


fixed('reduce_approval_expiry', 'api_approval_expiry', 'approval_requests', 'status updated_at',
      "old_row->>'id'=receipt.target_key AND old_row->>'status'='pending' "
      "AND (old_row->>'expires_at')::timestamp<=statement_timestamp() AND new_row->>'status'='expired' AND "+clock('updated_at'))
fixed('reduce_approval_expiry', 'api_approval_expiry', 'runs', 'status finished_at',
      "old_row->>'id'=root->>'run_id' AND root->>'action' IN ('tool.invoke','deepcrm.tool.continue') "
      "AND old_row->>'status'='waiting_approval' AND new_row->>'status'='failed' AND "+clock('finished_at'))
fixed('reduce_approval_expiry', 'api_approval_expiry', 'tasks', 'status updated_at',
      "old_row->>'run_id'=root->>'run_id' AND root->>'action' IN ('tool.invoke','deepcrm.tool.continue') "
      "AND new_row->>'status'='failed' AND "+clock('updated_at'))
fixed('reduce_approval_expiry', 'api_approval_expiry', 'agents', 'status updated_at',
      "old_row->>'id'=root->>'agent_id' AND old_row->>'status'='waiting_approval' "
      "AND new_row->>'status'='idle' AND "+clock('updated_at'))
fixed('reduce_agent_card_expiry', 'api_agent_card_expiry', 'agent_cards', 'status updated_at',
      "old_row->>'id'=receipt.target_key AND old_row->>'maintenance_metadata_captured'='true' "
      "AND old_row->>'status'='open' AND (old_row->>'expires_at')::timestamp<=statement_timestamp() "
      "AND new_row->>'status'='expired' AND "+clock('updated_at'))
fixed('reduce_agent_card_expiry', 'api_agent_card_expiry', 'runs', 'status finished_at',
      "receipt.source_variant='temporary_login' AND old_row->>'id'=root->>'wait_run_id' "
      "AND root->>'wait_run_id'=root->>'run_id' AND old_row->>'status'='waiting_input' "
      "AND new_row->>'status'='cancelled' AND "+clock('finished_at'))
fixed('reduce_agent_card_expiry', 'api_agent_card_expiry', 'browser_personal_access_grants',
      'status revoked_at updated_at', "receipt.source_variant='temporary_login' "
      "AND old_row->>'id'=root->>'temporary_login_grant_id' AND old_row->>'run_id'=root->>'run_id' "
      "AND old_row->>'status' IN ('pending','active') AND new_row->>'status'='expired' AND "+clock('revoked_at', 'updated_at'))
fixed('reduce_agent_card_expiry', 'api_agent_card_expiry', 'cloud_browser_sessions',
      'status connect_capability_ciphertext origin_gate released_by updated_at',
      "receipt.source_variant='temporary_login' AND old_row->>'run_id'=root->>'run_id' "
      "AND old_row->>'status' IN ('active','allocating') AND new_row->>'status'='releasing' "
      "AND new_row->>'connect_capability_ciphertext' IS NULL AND new_row->>'origin_gate' IS NULL "
      "AND new_row->>'released_by'='expired_browser_login_card' AND "+clock('updated_at')+
      " AND EXISTS(SELECT 1 FROM public.browser_personal_access_grants g WHERE g.id=(root->>'temporary_login_grant_id')::uuid "
      "AND g.session_id=(old_row->>'id')::uuid AND g.run_id=(root->>'run_id')::uuid "
      "AND g.organization_id=receipt.organization_id AND g.team_id=receipt.team_id AND g.isolation_state='active')")
fixed('reduce_push_presence_expiry', 'api_push_presence_expiry', 'user_push_surface_presence', '',
      "old_row->>'id'=receipt.target_key AND (old_row->>'last_seen_at')::timestamp<statement_timestamp()-interval '90 seconds'",
      'delete')
fixed('reduce_local_inference_expiry', 'api_local_inference_expiry', 'local_inference_attempts',
      'state failure_reason terminal_at updated_at', "receipt.source_variant='primary' AND old_row->>'id'=receipt.target_key "
      "AND old_row->>'state' IN ('queued','leased','accepted') AND (old_row->>'deadline_at')::timestamp<=statement_timestamp() "
      "AND new_row->>'state'='expired' AND new_row->>'failure_reason'='deadline_exceeded' AND "+clock('terminal_at', 'updated_at'))
fixed('reduce_local_inference_expiry', 'api_local_inference_expiry', 'local_inference_attempts', '',
      "receipt.source_variant='terminal_attempt' AND old_row->>'id'=receipt.target_key "
      "AND old_row->>'state' IN ('completed','failed','cancelled','expired') "
      "AND (old_row->>'terminal_at')::timestamp<=statement_timestamp()-interval '1 hour'", 'delete')
fixed('reduce_local_inference_expiry', 'api_local_inference_expiry', 'local_inference_frames', '',
      "(receipt.source_variant='terminal_attempt' AND old_row->>'attempt_id'=receipt.target_key) "
      "OR (receipt.source_variant='acknowledged_frame' AND old_row->>'id'=receipt.target_key "
      "AND (old_row->>'acknowledged_at')::timestamp<=statement_timestamp()-interval '1 hour')", 'delete')
fixed('reduce_import_staging_expiry', 'import_staging_expiry', 'comms_customer_import_batches',
      'staging_ciphertext staging_present lease_token lease_until state updated_at',
      "old_row->>'id'=receipt.target_key AND old_row->>'staging_present'='true' "
      "AND (old_row->>'expires_at')::timestamp<=statement_timestamp() AND (old_row->>'lease_until' IS NULL "
      "OR (old_row->>'lease_until')::timestamp<=statement_timestamp()) AND new_row->>'staging_ciphertext' IS NULL "
      "AND new_row->>'staging_present'='false' AND new_row->>'lease_token' IS NULL AND new_row->>'lease_until' IS NULL "
      "AND new_row->>'state'='expired' AND "+clock('updated_at'))
fixed('complete_vault_tombstone_erasure', 'model_subscription_vault_erasure', 'model_subscription_vault_tombstones',
      'deleted_at attempts last_error updated_at', "old_row->>'id'=receipt.target_key "
      "AND old_row->>'retirement_captured'='true' AND old_row->>'deleted_at' IS NULL AND "+clock('updated_at')+
      " AND (("+clock('deleted_at')+" AND new_row->'attempts'=old_row->'attempts' AND new_row->>'last_error' IS NULL) "
      "OR (new_row->>'deleted_at' IS NULL AND (new_row->>'attempts')::integer=(old_row->>'attempts')::integer+1 "
      "AND new_row->>'last_error'='Vault erasure deferred'))")
fixed('reduce_workflow_step_expiry', 'workflow_step_reap', 'workflow_step_runs',
      'status error_message finished_at lease_owner_id lease_expires_at deadline_at updated_at',
      "old_row->>'id'=receipt.target_key AND old_row->>'status'='running' "
      "AND ((old_row->>'lease_expires_at')::timestamp<=statement_timestamp() "
      "OR (old_row->>'deadline_at')::timestamp<=statement_timestamp()) AND new_row->>'status'='failed' "
      "AND new_row->>'error_message'=("+SUMMARY+") AND new_row->>'lease_owner_id' IS NULL "
      "AND new_row->>'lease_expires_at' IS NULL AND new_row->>'deadline_at' IS NULL AND "+clock('finished_at', 'updated_at'))
fixed('reduce_workflow_step_expiry', 'workflow_step_reap', 'workflow_step_runs', 'status finished_at updated_at',
      "old_row->>'workflow_run_id'=root->>'workflow_run_id' AND old_row->>'status' IN ('pending','blocked') "
      "AND new_row->>'status'='skipped' AND "+clock('finished_at', 'updated_at'))
fixed('reduce_workflow_step_expiry', 'workflow_step_reap', 'workflow_runs', 'status summary finished_at updated_at',
      "old_row->>'id'=root->>'workflow_run_id' AND old_row->>'status' IN ('pending','running') "
      "AND new_row->>'status'='failed' AND new_row->>'summary'=("+SUMMARY+") AND "+clock('finished_at', 'updated_at'))
fixed('reduce_comms_reply_expiry', 'stale_comms_reply', 'comms_messages',
      'delivery_state send_action_id rfc_message_id provider_message_id',
      "old_row->>'id'=receipt.target_key AND old_row->>'kind'='outbound' "
      "AND old_row->>'delivery_state' IN ('pending','dispatching') "
      "AND new_row->>'delivery_state' IN ('sent','failed','dispatching','delivery_unknown') "
      "AND (new_row->>'delivery_state'<>'sent' OR EXISTS(SELECT 1 FROM public.mailbox_send_actions a "
      "JOIN public.comms_streams s ON s.id=(root->>'stream_id')::uuid "
      "JOIN public.comms_endpoints e ON e.id=s.endpoint_id WHERE a.id=(new_row->>'send_action_id')::uuid "
      "AND a.client_request_id=(root->>'client_request_id')::uuid AND a.connection_id=e.mailbox_connection_id "
      "AND a.state='sent' AND a.organization_id=receipt.organization_id AND a.team_id=receipt.team_id "
      "AND a.isolation_state='active' AND s.organization_id=receipt.organization_id AND s.team_id=receipt.team_id "
      "AND s.isolation_state='active' AND e.organization_id=receipt.organization_id AND e.team_id=receipt.team_id "
      "AND e.isolation_state='active' AND new_row->>'rfc_message_id'=a.message_id "
      "AND new_row->>'provider_message_id'=a.message_id))")
fixed('reduce_comms_reply_expiry', 'stale_comms_reply', 'comms_messages', 'replied_at',
      "old_row->>'conversation_id'=root->>'conversation_id' AND old_row->>'stream_id'=root->>'stream_id' "
      "AND old_row->>'kind'='inbound' AND old_row->>'reply_claim_id'=root->>'client_request_id' "
      "AND old_row->>'replied_at' IS NULL AND old_row->>'no_reply_needed_at' IS NULL AND "+clock('replied_at'))
fixed('reduce_comms_reply_expiry', 'stale_comms_reply', 'comms_messages', 'reply_claim_id',
      "old_row->>'conversation_id'=root->>'conversation_id' AND old_row->>'stream_id'=root->>'stream_id' "
      "AND old_row->>'reply_claim_id'=root->>'client_request_id' AND new_row->>'reply_claim_id' IS NULL")
fixed('reduce_comms_reply_expiry', 'stale_comms_reply', 'comms_streams',
      'send_claim_id send_claimed_at send_claim_fence_revision updated_at',
      "old_row->>'id'=root->>'stream_id' AND old_row->>'send_claim_id'=root->>'client_request_id' "
      "AND new_row->>'send_claim_id' IS NULL AND new_row->>'send_claimed_at' IS NULL "
      "AND new_row->>'send_claim_fence_revision' IS NULL AND "+clock('updated_at'))
fixed('reduce_comms_reply_expiry', 'stale_comms_reply', 'comms_conversations',
      'revision oldest_needs_reply_at latest_message_at state resolution_outcome updated_at',
      "old_row->>'id'=root->>'conversation_id' AND (new_row->>'revision')::integer=(old_row->>'revision')::integer+1 "
      "AND new_row->>'state' IN ('needs_routing','needs_reply','waiting_on_customer','resolved','snoozed','closed_inactivity') "
      "AND "+clock('updated_at'))


def write_guard():
    branches = []
    for w in WRITES:
        unchanged = ('old_row-ARRAY['+','.join(lit(f) for f in w['fields'])+']::text[]='
                     'new_row-ARRAY['+','.join(lit(f) for f in w['fields'])+']::text[]') if w['verb']=='update' else 'true'
        branches.append(f"IF control->>'operation'={lit(w['operation'])} AND receipt.kind={lit(w['kind'])} "
                        f"AND target_table={lit(w['table'])} AND verb={lit(w['verb'])} "
                        f"AND ({w['predicate']}) AND ({unchanged}) THEN RETURN true; END IF;")
    return '''CREATE FUNCTION security.dispatch_maintenance_write_permitted(
 target_table text,verb text,old_row jsonb,new_row jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE control jsonb:=security.current_control(); receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt();
 root jsonb;
BEGIN
 IF receipt.id IS NULL OR old_row->>'isolation_state'<>'active'
  OR old_row->>'organization_id' IS DISTINCT FROM receipt.organization_id::text
  OR old_row->>'team_id' IS DISTINCT FROM receipt.team_id::text THEN RETURN false; END IF;
 SELECT metadata INTO root FROM security.sweep_target_refs WHERE id=receipt.target_id;
 '''+'\n '.join(branches)+'''
 RETURN false;
EXCEPTION WHEN data_exception THEN RETURN false;
END $write$;
ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;'''

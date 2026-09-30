"""Immutable311: fixed original-receipt metadata reducers, no private-content waiver."""
from collections import defaultdict
import json
from dispatch_selectors import GRANTS, ROOT, OPERATIONS, GRAPHS, compile_selectors, variants, literal, quote, columns
from maintenance_contracts import WRITES, write_guard
from reference_sql import function_registry

# This immutable311 generator uses its sealed source inputs. Later dispatch
# corrections compile the current manifest without rewriting this migration.
baseline = ROOT/'packages/db/scripts/maintenance-baseline'
OPERATIONS[:] = json.loads((baseline/'dispatch311-operations.json').read_text())['operations']
GRAPHS[:] = json.loads((baseline/'dispatch311-graphs.json').read_text())['graphs']
sql, selected = compile_selectors()
# Existing selectors/metadata policies are replaced coherently from the closed manifest.
sql = [s.replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)
       if s.startswith('CREATE FUNCTION ') else s for s in sql]
for table in selected:
    sql.insert(0, f'DROP POLICY IF EXISTS fixed_sweep_metadata ON public.{quote(table)};')
grouped = defaultdict(list)
for operation in variants():
    grouped[operation['kind']].append(operation['variant'])
sql.append('''CREATE OR REPLACE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE kind '''+' '.join('WHEN '+literal(k)+' THEN ARRAY['+','.join(literal(v) for v in values)+']::text[]'
                              for k, values in sorted(grouped.items()))+''' ELSE NULL END $variants$;''')
sweep=(ROOT/'api/prisma/migrations/20260930130200_exact_sweep_receipt_registry/migration.sql').read_text()
a=sweep.index('CREATE FUNCTION security.dispatch_sweep_proof(')
b=sweep.index('\nEND $proof$;',a)+len('\nEND $proof$;')
sweep=sweep[a:b].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
sweep=sweep.replace('statement_timestamp()', 'clock_timestamp()')
sweep=sweep.replace(' RETURN receipt;', ''' IF boot.id IS NULL OR boot.expires_at<=clock_timestamp()
  OR receipt.lease_expires_at<=clock_timestamp() OR security.current_control() IS NULL
  OR (security.current_control()->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN
  RAISE EXCEPTION 'Original sweep lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN receipt;''')
sql.append(sweep)
for name in ['maintenance-original-receipt.sql']:
    sql.append((ROOT/'packages/db/scripts/templates'/name).read_text())
sql.append(write_guard())
for name in ['maintenance-api.sql','maintenance-workflow.sql','maintenance-comms.sql','maintenance-import-vault.sql']:
    sql.append((ROOT/'packages/db/scripts/templates'/name).read_text())
rpc = ['dispatch_'+name for name in ['reduce_approval_expiry','reduce_agent_card_expiry',
       'reduce_push_presence_expiry','reduce_local_inference_expiry','reduce_workflow_step_expiry',
       'reduce_comms_reply_expiry','reduce_import_staging_expiry','read_vault_tombstone_erasure','complete_vault_tombstone_erasure']]
for name in rpc:
    sql.append(f'ALTER FUNCTION security.{name}(jsonb) OWNER TO nessie_dispatch_broker_owner;')
    sql.append(f'REVOKE ALL ON FUNCTION security.{name}(jsonb) FROM PUBLIC;')
    sql.append(f'GRANT EXECUTE ON FUNCTION security.{name}(jsonb) TO nessie_dispatch_control;')

# Preserve the entire latest owner guard, including original queue/source/descriptor and MCP branches.
owner = (ROOT/'api/prisma/migrations/20260930103400_private_mcp_original_audiences/migration.sql').read_text()
a = owner.index('CREATE OR REPLACE FUNCTION security.guard_content_owner()')
b = owner.index('\nEND $owner$;', a)+len('\nEND $owner$;')
owner = owner[a:b]
marker = "  IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;"
assert owner.count(marker)==1
owner = owner.replace(marker, marker+'''
  IF current_user='nessie_dispatch_broker_owner' AND TG_TABLE_SCHEMA='public' AND TG_OP='UPDATE' THEN
   IF security.dispatch_maintenance_write_permitted(TG_TABLE_NAME,'update',to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
  END IF;''')
sql.append(owner)
mechanical = (ROOT/'api/prisma/migrations/20260930130400_mechanical_target_graphs/migration.sql').read_text()
a = mechanical.index('CREATE FUNCTION security.guard_mechanical_write()')
b = mechanical.index('\nEND $write$;',a)+len('\nEND $write$;')
mechanical = mechanical[a:b].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
marker = " IF scope IS NULL THEN RAISE EXCEPTION 'Original scope required' USING ERRCODE='42501'; END IF;"
assert mechanical.count(marker)==1
mechanical = mechanical.replace(marker, ''' IF pg_has_role(session_user,'nessie_dispatch_control','MEMBER') THEN
  IF security.dispatch_maintenance_write_permitted(TG_TABLE_NAME,lower(TG_OP),to_jsonb(OLD),to_jsonb(NEW)) THEN
   IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
 END IF;
'''+marker)
sql.append(mechanical)
source=(ROOT/'api/prisma/migrations/20260930103300_crm_import_team_isolation/migration.sql').read_text()
a=source.index('CREATE FUNCTION security.normalize_customer_import_source()')
b=source.index('\nEND $source$;',a)+len('\nEND $source$;')
source=source[a:b].replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ',1)
source=source.replace('DECLARE s jsonb := security.require_team_scope();','DECLARE s jsonb;')
marker=" IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;"
assert source.count(marker)==1
source=source.replace(marker,marker+'''
 IF current_user='nessie_dispatch_broker_owner' AND TG_OP='UPDATE' THEN
  IF security.dispatch_maintenance_write_permitted(TG_TABLE_NAME,'update',to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 END IF;
 s:=security.require_team_scope();''')
sql.append(source)

# Runtime bookkeeping on an unarchived task is serialized by the same original
# Team metadata lock. Preserve the existing immutable archived snapshot rule.
board=(ROOT/'api/prisma/migrations/20260927120000_board_lifecycle/migration.sql').read_text()
a=board.index('CREATE FUNCTION protect_archived_board_tasks()')
b=board.index('$$ LANGUAGE plpgsql;',a)+len('$$ LANGUAGE plpgsql;')
board=board[a:b].replace('CREATE FUNCTION protect_archived_board_tasks()',
 'CREATE OR REPLACE FUNCTION public.protect_archived_board_tasks()',1)
board=board.replace('BEGIN\n', '''BEGIN
  IF current_user='nessie_dispatch_broker_owner' AND TG_OP='UPDATE' THEN
   IF security.dispatch_maintenance_write_permitted('tasks','update',to_jsonb(OLD),to_jsonb(NEW))
    AND NOT EXISTS(SELECT 1 FROM public.boards b WHERE b.id=NEW.board_id AND b.archived_at IS NOT NULL) THEN
    RETURN NEW;
   END IF;
  END IF;
''',1)
sql.append(board)
sql.append('''UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='protect_archived_board_tasks'
 AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function'
 AND r.signature=p.proargtypes::text;''')

reads = {
 'approval_requests':'id status action run_id agent_id expires_at updated_at',
 'runs':'id status agent_id', 'tasks':'id run_id board_id', 'agents':'id status',
 'boards':'id archived_at',
 'agent_cards':'id status expires_at wait_run_id run_id agent_id thread_id temporary_login_grant_id maintenance_metadata_captured',
 'browser_personal_access_grants':'id run_id agent_id thread_id session_id status',
 'cloud_browser_sessions':'id run_id status',
 'model_subscription_credentials':'id vault_secret_name',
 'model_subscription_vault_tombstones':'id user_id subscription_id credential_id vault_secret_name retirement_captured deleted_at attempts',
 'comms_messages':'id kind conversation_id stream_id client_request_id send_action_id rfc_message_id provider_message_id delivery_state created_at dispatched_at reply_claim_id replied_at no_reply_needed_at imported_at occurred_at',
 'comms_streams':'id endpoint_id send_claim_id send_claim_fence_revision',
 'comms_endpoints':'id mailbox_connection_id meta_page_connection_id',
 'comms_conversations':'id state send_fence_revision revision',
 'mailbox_send_actions':'id state message_id client_request_id connection_id',
 'workflow_step_runs':'id workflow_run_id status lease_expires_at deadline_at', 'workflow_runs':'id status',
 'local_inference_attempts':'id state deadline_at terminal_at',
 'local_inference_frames':'id attempt_id acknowledged_at',
 'user_push_surface_presence':'id last_seen_at',
 'comms_customer_import_batches':'id staging_present expires_at lease_until',
}
updates=defaultdict(set)
deleted=set()
for write in WRITES:
    if write['verb']=='update':
        updates[write['table']].update(write['fields'])
    else:
        deleted.add(write['table'])
for table, fields in reads.items():
    fields=set(fields.split())|{'organization_id','team_id','isolation_state'}
    assert fields<=columns(table),(table,fields-columns(table))
    sql.append('GRANT SELECT('+','.join(quote(f) for f in sorted(fields))+') ON public.'+quote(table)+' TO nessie_dispatch_broker_owner;')
    sql.append('CREATE POLICY fixed_maintenance_metadata ON public.'+quote(table)+
               " FOR SELECT TO nessie_dispatch_broker_owner USING(isolation_state='active' AND organization_id IS NOT NULL AND team_id IS NOT NULL);")
for table, fields in updates.items():
    assert fields<=columns(table),(table,fields-columns(table))
    sql.append('GRANT UPDATE('+','.join(quote(f) for f in sorted(fields))+') ON public.'+quote(table)+' TO nessie_dispatch_broker_owner;')
    sql.append('CREATE POLICY fixed_maintenance_update ON public.'+quote(table)+
               " FOR UPDATE TO nessie_dispatch_broker_owner USING(isolation_state='active') WITH CHECK(isolation_state='active');")
delete_order = ['local_inference_frames', 'local_inference_attempts', 'user_push_surface_presence']
assert set(delete_order) == deleted
for table in delete_order:
    sql.append('GRANT DELETE ON public.'+quote(table)+' TO nessie_dispatch_broker_owner;')
    sql.append('CREATE POLICY fixed_maintenance_delete ON public.'+quote(table)+
               " FOR DELETE TO nessie_dispatch_broker_owner USING(isolation_state='active');")
for table in ['comms_customer_import_batches','model_subscription_vault_tombstones']:
    sql.append(f'CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public.{quote(table)} '
               'FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();')
sql.append('''GRANT SELECT(credential_id,subscription_id,organization_id,team_id,user_id,vault_secret_name)
 ON security.subscription_credential_origins TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_original_retirement_metadata ON security.subscription_credential_origins FOR SELECT
 TO nessie_dispatch_broker_owner USING(true);''')
sql.append(function_registry(['dispatch_candidate_rows','dispatch_candidate_current','dispatch_variant_names','dispatch_sweep_proof',
 'guard_content_owner','guard_mechanical_write','normalize_customer_import_source'],update=True))
sql.append(function_registry(['dispatch_maintenance_begin','dispatch_maintenance_receipt','dispatch_maintenance_finish',
 'dispatch_maintenance_write_permitted',*rpc]))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(literal(t) for t in sorted(set(selected)|set(reads)))+']);')
sql.append("SELECT security.record_table_contracts('security',ARRAY['sweep_claim_receipts','subscription_credential_origins']);")
out=ROOT/'api/prisma/migrations/20260930131100_original_metadata_maintenance/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled='\n'.join(sql)+'\n'
if out.exists():
    assert out.read_text()==compiled,'Published migration is immutable; add a correction.'
else:
    out.write_text(compiled)
print('Compiled nine fixed original-receipt metadata maintenance actions.')
